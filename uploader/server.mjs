// Internal HTTP API for Splatoon 1 (Wii U) Splatfest dry-run and BOSS publishing.
// Intended for the internal network only (never exposed publicly), gated by X-Internal-Key.
import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { createFestivalRunner, readCurrentFestival, ValidationError } from './festival.mjs';

const maxBodyBytes = 64 * 1024;

class BodyError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

export function authEqual(actual, expected) {
	if (typeof actual !== 'string' || typeof expected !== 'string' || !expected) return false;
	const a = createHash('sha256').update(actual).digest();
	const b = createHash('sha256').update(expected).digest();
	return timingSafeEqual(a, b);
}

export function parseListenAddr(addr) {
	const raw = (addr || '0.0.0.0:20260').trim();
	const idx = raw.lastIndexOf(':');
	if (idx < 0) return { host: '0.0.0.0', port: Number(raw) || 20260 };
	const host = raw.slice(0, idx) || '0.0.0.0';
	const port = Number(raw.slice(idx + 1));
	return { host, port: Number.isInteger(port) && port >= 0 ? port : 20260 };
}

function sendJSON(res, status, data) {
	const body = JSON.stringify(data);
	res.writeHead(status, {
		'Content-Type': 'application/json',
		'Cache-Control': 'no-store'
	});
	res.end(body);
}

async function readJSONBody(req) {
	const chunks = [];
	let total = 0;
	for await (const chunk of req) {
		total += chunk.length;
		if (total > maxBodyBytes) {
			throw new BodyError(413, 'request body too large');
		}
		chunks.push(chunk);
	}
	const text = Buffer.concat(chunks).toString('utf8').trim();
	if (!text) {
		throw new BodyError(400, 'request body is required');
	}
	try {
		return JSON.parse(text);
	} catch {
		throw new BodyError(400, 'invalid JSON body');
	}
}

export function createServer({ apiKey, dataDir, runner, currentReader = () => readCurrentFestival(dataDir) }) {
	if (!apiKey) {
		throw new Error('ROTATIONATOR_API_KEY is required');
	}
	return http.createServer(async (req, res) => {
		const url = new URL(req.url || '/', 'http://localhost');
		const method = req.method || 'GET';

		if (method === 'GET' && url.pathname === '/healthz') {
			res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
			res.end('ok\n');
			return;
		}

		if (!url.pathname.startsWith('/internal/')) {
			sendJSON(res, 404, { error: 'not found' });
			return;
		}

		if (!authEqual(req.headers['x-internal-key'] || '', apiKey)) {
			sendJSON(res, 401, { error: 'unauthorized' });
			return;
		}

		try {
			if (method === 'GET' && url.pathname === '/internal/v1/festival/current') {
				sendJSON(res, 200, { current: currentReader() });
				return;
			}
			if (method === 'POST' && (url.pathname === '/internal/v1/festival/dry-run' || url.pathname === '/internal/v1/festival/publish')) {
				const rawPlan = await readJSONBody(req);
				const publish = url.pathname.endsWith('/publish');
				const out = await runner.run({ rawPlan, publish });
				sendJSON(res, 200, out);
				return;
			}
			sendJSON(res, 404, { error: 'not found' });
		} catch (err) {
			if (err instanceof BodyError) {
				sendJSON(res, err.status, { error: err.message });
				return;
			}
			if (err instanceof ValidationError) {
				sendJSON(res, 400, { error: err.message });
				return;
			}
			sendJSON(res, 500, { error: err?.message || 'internal error' });
		}
	});
}

async function main() {
	const env = (k, d = '') => process.env[k]?.trim() || d;
	const apiKey = env('ROTATIONATOR_API_KEY');
	if (Buffer.byteLength(apiKey, 'utf8') < 32) {
		console.error('ROTATIONATOR_API_KEY must be at least 32 bytes');
		process.exit(2);
	}
	const grpcHost = env('ROTATIONATOR_GRPC_HOST', 'openpak-nn-boss:20081');
	const grpcApiKey = env('ROTATIONATOR_GRPC_APIKEY', env('PN_BOSS_CONFIG_GRPC_BOSS_SERVER_API_KEY'));
	if (!grpcApiKey) {
		console.error('missing ROTATIONATOR_GRPC_APIKEY');
		process.exit(2);
	}
	const [{ request }, { createChannel, createClient, Metadata }, { BossServiceDefinition }, { decryptWiiU }] = await Promise.all([
		import('undici'),
		import('nice-grpc'),
		import('@pretendonetwork/grpc/boss/v2/boss_service'),
		import('@pretendonetwork/boss-crypto')
	]);

	const apps = env('ROTATIONATOR_APP_IDS', 'bb6tOEckvgZ50ciH,rjVlM7hUXPxmYQJh,zvGSM4kOrXpkKnpT')
		.split(',')
		.map(s => s.trim())
		.filter(Boolean);
	const dataDir = env('ROTATIONATOR_DATA_DIR', '/data');
	const npdiUrl = env('ROTATIONATOR_NPDI_URL', 'http://openpak-nn-boss:20080');
	const npdiHost = env('ROTATIONATOR_NPDI_HOST', 'npdi.cdn.openpak.org');
	const aes = env('ROTATIONATOR_WIIU_AES_KEY', env('PN_BOSS_CONFIG_BOSS_WIIU_AES_KEY'));
	const hmac = env('ROTATIONATOR_WIIU_HMAC_KEY', env('PN_BOSS_CONFIG_BOSS_WIIU_HMAC_KEY'));

	const grpc = createClient(BossServiceDefinition, createChannel(grpcHost), {
		'*': { metadata: new Metadata({ 'X-API-Key': grpcApiKey }) }
	});

	const runner = createFestivalRunner({
		dataDir,
		apps,
		grpc,
		npdiUrl,
		npdiHost,
		aes,
		hmac,
		requestFn: request,
		decryptFn: decryptWiiU
	});

	const server = createServer({ apiKey, dataDir, runner });
	const { host, port } = parseListenAddr(env('ROTATIONATOR_API_ADDR', '0.0.0.0:20260'));
	server.requestTimeout = 120_000;
	server.headersTimeout = 10_000;
	server.listen(port, host, () => {
		console.log(`rotationator Splatfest API listening on ${host}:${port}`);
	});

	const shutdown = () => {
		server.close(() => process.exit(0));
		setTimeout(() => process.exit(1), 5000).unref();
	};
	process.on('SIGINT', shutdown);
	process.on('SIGTERM', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch(err => {
		console.error(err);
		process.exit(1);
	});
}
