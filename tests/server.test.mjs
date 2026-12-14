import { texture } from './texture-fixture.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createFestivalRunner, readCurrentFestival, validatePlan, ValidationError } from '../uploader/festival.mjs';
import { createServer } from '../uploader/server.mjs';

const scratchRoot = path.resolve(import.meta.dirname, '../../../../..', 'scratch/tmp');

function makeTempDir() {
	if (existsSync(scratchRoot)) {
		return mkdtempSync(path.join(scratchRoot, 'rot-test-'));
	}
	return mkdtempSync(path.join(import.meta.dirname, '.tmp-'));
}

async function startTestServer(deps) {
	const srv = createServer(deps);
	await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
	const addr = srv.address();
	const base = `http://127.0.0.1:${addr.port}`;
	return {
		base,
		close: () => new Promise(resolve => srv.close(resolve))
	};
}

test('validatePlan accepts camelCase and enforces all constraints', () => {
	const plan = validatePlan({
		id: 2101,
		teams: [' Dawn ', 'Dusk'],
		stages: [1, 7, 8],
		announce: '2030-01-01T10:00:00Z',
		start: '2030-01-05T10:00:00Z',
		end: '2030-01-06T10:00:00Z',
		result: '2030-01-06T11:00:00Z'
	}, { requireFutureStart: true, nowMs: Date.parse('2029-12-01T00:00:00Z') });

	assert.equal(plan.Id, 2101);
	assert.deepEqual(plan.Teams, ['Dawn', 'Dusk']);
	assert.deepEqual(plan.Stages, [1, 7, 8]);

	assert.throws(() => validatePlan({ id: 0, teams: ['A', 'B'], stages: [0, 1, 2], announce: '2030-01-01T00:00:00Z', start: '2030-01-02T00:00:00Z', end: '2030-01-03T00:00:00Z', result: '2030-01-04T00:00:00Z' }), ValidationError);
	assert.throws(() => validatePlan({ id: 1, teams: ['Alpha', 'alpha'], stages: [0, 1, 2], announce: '2030-01-01T00:00:00Z', start: '2030-01-02T00:00:00Z', end: '2030-01-03T00:00:00Z', result: '2030-01-04T00:00:00Z' }), ValidationError);
	assert.throws(() => validatePlan({ id: 1, teams: ['TooLongTeamName', 'B'], stages: [0, 1, 2], announce: '2030-01-01T00:00:00Z', start: '2030-01-02T00:00:00Z', end: '2030-01-03T00:00:00Z', result: '2030-01-04T00:00:00Z' }), ValidationError);
	assert.throws(() => validatePlan({ id: 1, teams: ['A', 'B'], stages: [0, 1, 1], announce: '2030-01-01T00:00:00Z', start: '2030-01-02T00:00:00Z', end: '2030-01-03T00:00:00Z', result: '2030-01-04T00:00:00Z' }), ValidationError);
	assert.throws(() => validatePlan({ id: 1, teams: ['A', 'B'], stages: [0, 1, 16], announce: '2030-01-01T00:00:00Z', start: '2030-01-02T00:00:00Z', end: '2030-01-03T00:00:00Z', result: '2030-01-04T00:00:00Z' }), ValidationError);
	assert.throws(() => validatePlan({ id: 1, teams: ['A', 'B'], stages: [0, 1, 2], announce: '2030-01-02T00:00:00Z', start: '2030-01-01T00:00:00Z', end: '2030-01-03T00:00:00Z', result: '2030-01-04T00:00:00Z' }), ValidationError);
	assert.throws(() => validatePlan({ id: 1, teams: ['A', 'B'], stages: [0, 1, 2], announce: '2025-01-01T00:00:00Z', start: '2025-01-02T00:00:00Z', end: '2025-01-03T00:00:00Z', result: '2025-01-04T00:00:00Z' }, { requireFutureStart: true, nowMs: Date.parse('2026-01-01T00:00:00Z') }), ValidationError);
});

test('HTTP API auth, dry-run, publish, serialization and isolation', async () => {
	const dir = makeTempDir();
	try {
		// Seed a sentinel rotation schedule.json and last.byaml to verify they are untouched.
		writeFileSync(path.join(dir, 'last.byaml'), 'rot-last');
		writeFileSync(path.join(dir, 'schedule.json'), '{"sentinel":true}');
		writeFileSync(path.join(dir, 'festival-last.byaml'), 'fest-seed');

		const uploads = [];
		let activeCalls = 0;
		let maxConcurrent = 0;
		let nextId = 9000;

		const runner = createFestivalRunner({
			dataDir: dir,
			apps: ['app1', 'app2', 'app3'],
			aes: 'test', hmac: 'test',
			requestFn: async url => ({ statusCode: 200, body: { arrayBuffer: async () => texture(url.split('/').pop(), 1020) } }),
			decryptFn: content => ({ content }),
			grpc: {
				async listFilesWUP({ bossAppId }) {
					return { files: ['HapTexture.bfres', 'PanelTexture.bfres'].map(name =>
						({ bossAppId, name, dataId: 1n, hash: name })) };
				},
				async uploadFileWUP(req) {
					uploads.push(req);
					nextId++;
					return { file: { dataId: BigInt(nextId) } };
				}
			},
			nowFn: () => Date.parse('2026-12-01T00:00:00Z'),
			async runDotnet(_last, planPath, outPath) {
				activeCalls++;
				maxConcurrent = Math.max(maxConcurrent, activeCalls);
				await new Promise(r => setTimeout(r, 25));
				const parsed = JSON.parse(readFileSync(planPath, 'utf8'));
				writeFileSync(outPath, `BYAML:${parsed.Id}:${parsed.Teams.join('-')}`);
				activeCalls--;
			}
		});

		const { base, close } = await startTestServer({ apiKey: 'test-internal-secret-key', dataDir: dir, runner });
		try {
			const h = await fetch(`${base}/healthz`);
			assert.equal(h.status, 200);

			const unauth = await fetch(`${base}/internal/v1/festival/current`);
			assert.equal(unauth.status, 401);

			const cur0 = await fetch(`${base}/internal/v1/festival/current`, { headers: { 'X-Internal-Key': 'test-internal-secret-key' } });
			assert.equal(cur0.status, 200);
			assert.deepEqual(await cur0.json(), { current: null });

			const pastPlan = {
				id: 2100,
				teams: ['Red', 'Blue'],
				stages: [1, 2, 3],
				announce: '2026-01-01T00:00:00Z',
				start: '2026-01-02T00:00:00Z',
				end: '2026-01-03T00:00:00Z',
				result: '2026-01-04T00:00:00Z'
			};

			// Dry-run allows past start (for offline/generator tests) and does not upload.
			const dryRes = await fetch(`${base}/internal/v1/festival/dry-run`, {
				method: 'POST',
				headers: { 'X-Internal-Key': 'test-internal-secret-key', 'Content-Type': 'application/json' },
				body: JSON.stringify(pastPlan)
			});
			assert.equal(dryRes.status, 200);
			const dryBody = await dryRes.json();
			assert.equal(dryBody.dry_run, true);
			assert.equal(dryBody.id, 2100);
			assert.equal(uploads.length, 0);

			// Publish rejects past start.
			const badPub = await fetch(`${base}/internal/v1/festival/publish`, {
				method: 'POST',
				headers: { 'X-Internal-Key': 'test-internal-secret-key', 'Content-Type': 'application/json' },
				body: JSON.stringify(pastPlan)
			});
			assert.equal(badPub.status, 400);

			const futurePlan = {
				id: 2101,
				teams: ['Dawn', 'Dusk'],
				stages: [1, 7, 8],
				announce: '2027-01-01T10:00:00Z',
				start: '2027-01-05T10:00:00Z',
				end: '2027-01-06T10:00:00Z',
				result: '2027-01-06T11:00:00Z'
			};

			// Concurrent dry-run + publish must serialize cleanly.
			const [r1, r2] = await Promise.all([
				fetch(`${base}/internal/v1/festival/dry-run`, {
					method: 'POST',
					headers: { 'X-Internal-Key': 'test-internal-secret-key', 'Content-Type': 'application/json' },
					body: JSON.stringify(futurePlan)
				}),
				fetch(`${base}/internal/v1/festival/publish`, {
					method: 'POST',
					headers: { 'X-Internal-Key': 'test-internal-secret-key', 'Content-Type': 'application/json' },
					body: JSON.stringify(futurePlan)
				})
			]);
			assert.equal(r1.status, 200);
			assert.equal(r2.status, 200);
			assert.equal(maxConcurrent, 1);

			const pubBody = await r2.json();
			assert.equal(pubBody.dry_run, false);
			assert.deepEqual(pubBody.data_ids, { app1: '9003', app2: '9006', app3: '9009' });
			assert.equal(uploads.length, 9);
			assert.equal(uploads[0].taskId, 'optdat2');
			assert.deepEqual(uploads.slice(0, 3).map(u => u.name), ['HapTexture.bfres', 'PanelTexture.bfres', 'Festival.byaml']);

			const cur1 = await (await fetch(`${base}/internal/v1/festival/current`, { headers: { 'X-Internal-Key': 'test-internal-secret-key' } })).json();
			assert.equal(cur1.current.id, 2101);
			assert.equal(readCurrentFestival(dir).id, 2101);

			// Rotation sentinel files untouched!
			assert.equal(readFileSync(path.join(dir, 'last.byaml'), 'utf8'), 'rot-last');
			assert.equal(readFileSync(path.join(dir, 'schedule.json'), 'utf8'), '{"sentinel":true}');
		} finally {
			await close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
