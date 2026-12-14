import { publishFestivalFiles } from './textures.mjs';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export class ValidationError extends Error {
	constructor(message) {
		super(message);
		this.name = 'ValidationError';
	}
}

function pick(obj, pascal, camel) {
	if (obj[pascal] !== undefined) return obj[pascal];
	return obj[camel];
}

function parseIntStrict(v, label) {
	if (typeof v === 'number') {
		if (!Number.isInteger(v)) throw new ValidationError(`${label} must be an integer`);
		return v;
	}
	if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) {
		const n = Number(v.trim());
		if (Number.isSafeInteger(n)) return n;
	}
	throw new ValidationError(`${label} must be an integer`);
}

function parseISO(v, label) {
	if (typeof v !== 'string' || !v.trim()) {
		throw new ValidationError(`${label} timestamp is required`);
	}
	const ms = Date.parse(v);
	if (!Number.isFinite(ms) || ms <= 0) {
		throw new ValidationError(`${label} is not a valid timestamp`);
	}
	return { ms, iso: new Date(ms).toISOString() };
}

/**
 * Normalizes and validates a Splatoon 1 festival plan against FestivalCommand.cs rules.
 * Returns the PascalCase object expected by Rotationator.dll.
 */
export function validatePlan(raw, { requireFutureStart = false, nowMs = Date.now() } = {}) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		throw new ValidationError('festival plan must be a JSON object');
	}
	const id = parseIntStrict(pick(raw, 'Id', 'id'), 'id');
	if (id <= 0 || id > 0x7fffffff) {
		throw new ValidationError('id must be a positive 32-bit integer');
	}

	if (requireFutureStart && (id < 1000 || id > 9999)) {
		throw new ValidationError('publishing requires a four-digit festival ID for the texture names');
	}

	const rawTeams = pick(raw, 'Teams', 'teams');
	if (!Array.isArray(rawTeams) || rawTeams.length !== 2) {
		throw new ValidationError('teams must contain exactly two team names');
	}
	const teams = rawTeams.map((t, idx) => {
		if (typeof t !== 'string') throw new ValidationError(`team ${idx + 1} must be a string`);
		const trimmed = t.trim();
		if (!trimmed) throw new ValidationError(`team ${idx + 1} must not be empty`);
		if (trimmed.length > 12) throw new ValidationError(`team ${idx + 1} exceeds 12 characters`);
		if (/[\x00-\x1f\x7f]/.test(trimmed)) throw new ValidationError(`team ${idx + 1} contains control characters`);
		return trimmed;
	});
	if (teams[0].toLowerCase() === teams[1].toLowerCase()) {
		throw new ValidationError('teams must be distinct');
	}

	const rawStages = pick(raw, 'Stages', 'stages');
	if (!Array.isArray(rawStages) || rawStages.length !== 3) {
		throw new ValidationError('stages must contain exactly three stage IDs');
	}
	const stages = rawStages.map((s, idx) => {
		const n = parseIntStrict(s, `stages[${idx}]`);
		if (n < 0 || n > 15) throw new ValidationError(`stages[${idx}] must be between 0 and 15`);
		return n;
	});
	if (new Set(stages).size !== 3) {
		throw new ValidationError('stages must be distinct');
	}

	const announce = parseISO(pick(raw, 'Announce', 'announce'), 'announce');
	const start = parseISO(pick(raw, 'Start', 'start'), 'start');
	const end = parseISO(pick(raw, 'End', 'end'), 'end');
	const result = parseISO(pick(raw, 'Result', 'result'), 'result');
	if (!(announce.ms < start.ms && start.ms < end.ms && end.ms < result.ms)) {
		throw new ValidationError('timestamps must be strictly ordered: announce < start < end < result');
	}
	if (requireFutureStart && !(start.ms > nowMs)) {
		throw new ValidationError('festival start must be in the future');
	}

	return {
		Id: id,
		Teams: teams,
		Stages: stages,
		Announce: announce.iso,
		Start: start.iso,
		End: end.iso,
		Result: result.iso
	};
}

/**
 * Ensures a plaintext seed file exists at targetPath by downloading and decrypting
 * the newest matching BOSS file when absent.
 */
export async function ensureBossSeed({ targetPath, ...options }) {
	if (existsSync(targetPath)) return { seeded: false };
	const { content, dataId } = await readBossFile(options);
	const tmp = `${targetPath}.${randomUUID()}.tmp`;
	writeFileSync(tmp, content);
	renameSync(tmp, targetPath);
	return { seeded: true, dataId };
}

export async function readBossFile({ grpc, appId, taskId, filename, npdiUrl, npdiHost, aes, hmac, requestFn, decryptFn }) {
	if (!aes || !hmac) {
		throw new Error(`missing ROTATIONATOR_WIIU_AES_KEY/HMAC_KEY to decrypt the served file`);
	}
	const { files } = await grpc.listFilesWUP({ bossAppId: appId, taskId, any: true });
	const f = (files || []).filter(x => x.name === filename).sort((a, b) => Number(b.dataId - a.dataId))[0];
	if (!f) {
		throw new Error(`nn-boss has no ${filename} to start from`);
	}
	const r = await requestFn(`${npdiUrl}/p01/data/1/${f.bossAppId}/${f.dataId}/${f.hash}`, { headers: { Host: npdiHost } });
	if (r.statusCode > 299) {
		throw new Error(`download failed: ${r.statusCode}`);
	}
	const enc = Buffer.from(await r.body.arrayBuffer());
	const { content } = decryptFn(enc, aes, hmac);
	return { content, dataId: String(f.dataId) };
}

export async function publishFestival(options, id, festival) {
	const { grpc, apps } = options;
	return publishFestivalFiles({
		apps, id, festival,
		async readFile(appId, filename) {
			return (await readBossFile({ ...options, appId, taskId: 'optdat2', filename })).content;
		},
		async upload(bossAppId, name, data) {
			const { file } = await grpc.uploadFileWUP({
				taskId: 'optdat2', bossAppId, name, type: 'AppData',
				supportedCountries: [], supportedLanguages: [], attributes: {},
				nameEqualsDataId: false, data, notifyOnNew: ['app'], notifyLed: false
			});
			if (!file) throw new Error(`upload of ${name} to ${bossAppId} failed`);
			return String(file.dataId);
		}
	});
}

export function readCurrentFestival(dataDir) {
	const path = `${dataDir}/festival-current.json`;
	if (!existsSync(path)) return null;
	try {
		return JSON.parse(readFileSync(path, 'utf8'));
	} catch {
		return null;
	}
}

/**
 * Creates a single-flight Splatfest generator/uploader for Splatoon 1 (Wii U).
 * Uses only festival-last.byaml, festival-next.byaml, festival-current.json, and
 * temporary .festival-plan-*.json files under dataDir so weekly rotation files stay untouched.
 */
export function createFestivalRunner({
	dataDir,
	apps,
	grpc,
	npdiUrl,
	npdiHost,
	aes,
	hmac,
	requestFn,
	decryptFn,
	runDotnet = async (lastPath, planPath, outPath) => {
		await execFileAsync('dotnet', ['/app/rotationator/Rotationator.dll', 'festival', lastPath, planPath, outPath]);
	},
	ensureSeed,
	nowFn = () => Date.now()
}) {
	mkdirSync(dataDir, { recursive: true });
	let queue = Promise.resolve();

	function serialized(fn) {
		const next = queue.then(fn, fn);
		queue = next.catch(() => {});
		return next;
	}

	const seedFn = ensureSeed || (() => ensureBossSeed({
		grpc,
		appId: apps[0],
		taskId: 'optdat2',
		filename: 'Festival.byaml',
		targetPath: `${dataDir}/festival-last.byaml`,
		npdiUrl,
		npdiHost,
		aes,
		hmac,
		requestFn,
		decryptFn
	}));

	return {
		async run({ rawPlan, publish = false }) {
			const plan = validatePlan(rawPlan, { requireFutureStart: publish, nowMs: nowFn() });
			return serialized(async () => {
				await seedFn();
				const last = `${dataDir}/festival-last.byaml`;
				const next = `${dataDir}/festival-next.byaml`;
				const planPath = `${dataDir}/.festival-plan-${randomUUID()}.json`;
				writeFileSync(planPath, JSON.stringify(plan, null, 2));
				try {
					await runDotnet(last, planPath, next);
				} finally {
					try {
						unlinkSync(planPath);
					} catch {
						// best effort cleanup
					}
				}
				const buf = readFileSync(next);
				const sha256 = createHash('sha256').update(buf).digest('hex');
				const summary = {
					ok: true,
					dry_run: !publish,
					id: plan.Id,
					teams: plan.Teams,
					stages: plan.Stages,
					announce: plan.Announce,
					start: plan.Start,
					end: plan.End,
					result: plan.Result,
					bytes: buf.length,
					sha256
				};
				if (!publish) {
					return summary;
				}
				const dataIds = await publishFestival({
					grpc, apps, npdiUrl, npdiHost, aes, hmac, requestFn, decryptFn
				}, plan.Id, buf);
				renameSync(next, last);
				const current = {
					...summary,
					dry_run: false,
					data_ids: dataIds,
					published_at: new Date(nowFn()).toISOString()
				};
				const curPath = `${dataDir}/festival-current.json`;
				const curTmp = `${curPath}.${randomUUID()}.tmp`;
				writeFileSync(curTmp, JSON.stringify(current, null, 2));
				renameSync(curTmp, curPath);
				return current;
			});
		}
	};
}
