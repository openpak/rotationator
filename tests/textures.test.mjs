import assert from 'node:assert/strict';
import test from 'node:test';
import { festivalTexture, publishFestivalFiles } from '../uploader/textures.mjs';
import { texture } from './texture-fixture.mjs';

for (const name of ['HapTexture.bfres', 'PanelTexture.bfres']) {
	test(`${name} rewrites only the ID in the expected records`, () => {
		const input = texture(name, 1020);
		const result = festivalTexture(name, input, 2101);
		assert.equal(result.changed, true);
		assert.deepEqual(result.data, texture(name, 2101));
		assert.deepEqual(input, texture(name, 1020));
		assert.equal(festivalTexture(name, result.data, 2101).changed, false);
		for (const id of [1, 10000, 1234.5]) assert.throws(() => festivalTexture(name, input, id));
		for (const offset of [0, 4, 8, 12, 20, 24, 28, 64, 68, 96]) {
			const bad = Buffer.from(input);
			bad[offset] ^= 1;
			assert.throws(() => festivalTexture(name, bad, 2101));
		}
	});
}

test('a malformed last region prevents all writes, retries skip current textures', async () => {
	const calls = [];
	const args = {
		apps: ['a', 'b'], id: 2101, festival: Buffer.from('news'),
		readFile: (app, name) => app === 'b' ? Buffer.alloc(0) : texture(name, 1020),
		upload: (app, name) => calls.push([app, name])
	};
	await assert.rejects(publishFestivalFiles(args), /Unsupported/);
	assert.deepEqual(calls, []);
	args.readFile = (app, name) => texture(name, app === 'a' ? 2101 : 1020);
	assert.deepEqual(await publishFestivalFiles(args), { a: 1, b: 4 });
	assert.deepEqual(calls, [['a', 'Festival.byaml'], ['b', 'HapTexture.bfres'],
		['b', 'PanelTexture.bfres'], ['b', 'Festival.byaml']]);
});

test('repair mode leaves the event file alone and resumes after a partial upload', async () => {
	const files = new Map();
	const calls = [];
	let fail = true;
	const options = {
		apps: ['region'], id: 2101,
		readFile: (_, name) => files.get(name) ?? texture(name, 1020),
		upload: (_, name, data) => {
			calls.push(name);
			if (fail && name === 'PanelTexture.bfres') throw new Error('interrupted');
			files.set(name, data);
		}
	};
	await assert.rejects(publishFestivalFiles(options), /interrupted/);
	fail = false;
	await publishFestivalFiles(options);
	await publishFestivalFiles(options);
	assert.deepEqual(calls, ['HapTexture.bfres', 'PanelTexture.bfres', 'PanelTexture.bfres']);
});
