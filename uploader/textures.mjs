// The game resolves these names using FestivalId. Only rewrite the fixed-width
// ID inside known BFRES string records. Leave offsets, dictionaries and pixels intact.
const layouts = {
	'HapTexture.bfres': ['HapTexture#', 'M_body_#_TeamA_Alb', 'M_body_#_TeamB_Alb',
		'M_body_#_TeamA_Alb.ftxb', 'M_body_#_TeamB_Alb.ftxb'],
	'PanelTexture.bfres': ['PanelTexture#', 'Panel_#', 'Panel_#.ftxb']
};

export function festivalTexture(name, input, id) {
	const layout = layouts[name];
	const data = Buffer.from(input);
	const invalid = () => { throw new Error(`Unsupported festival texture layout in ${name}`); };
	if (!Number.isInteger(id) || id < 1000 || id > 9999) throw new Error('Festival textures require a four-digit ID');
	if (!Array.isArray(layout) || data.length < 32 || data.toString('latin1', 0, 4) !== 'FRES' ||
		data.readUInt32BE(4) !== 0x03050003 || data.readUInt16BE(8) !== 0xfeff ||
		data.readUInt32BE(12) !== data.length) invalid();
	const start = 28 + data.readInt32BE(28);
	const end = start + data.readUInt32BE(24);
	if (start < 32 || end > data.length || start % 4 || data.readInt32BE(20) + 20 !== start + 4) invalid();
	let pos = start;
	let previous;
	for (const pattern of layout) {
		const length = pattern.length + 3;
		if (pos + 4 + length >= end || data.readUInt32BE(pos) !== length || data[pos + 4 + length] !== 0) invalid();
		const offset = pos + 4 + pattern.indexOf('#');
		previous ??= data.toString('latin1', offset, offset + 4);
		if (!/^\d{4}$/.test(previous) || data.toString('latin1', pos + 4, pos + 4 + length) !== pattern.replace('#', previous)) invalid();
		data.write(String(id), offset, 4, 'ascii');
		pos += 4 + Math.ceil((length + 1) / 4) * 4;
	}
	if (pos !== end) invalid();
	return { data, changed: previous !== String(id) };
}

export async function publishFestivalFiles({ apps, id, readFile, upload, festival }) {
	// Validate every region before the first write. Retry reads the latest
	// served textures, so completed texture writes need not be repeated.
	const pending = [];
	for (const app of apps) {
		const files = [];
		for (const name of Object.keys(layouts)) {
			const { data, changed } = festivalTexture(name, await readFile(app, name), id);
			if (changed) files.push({ name, data });
		}
		pending.push({ app, files });
	}
	const ids = {};
	for (const { app, files } of pending) {
		for (const { name, data } of files) await upload(app, name, data);
		if (festival) ids[app] = await upload(app, 'Festival.byaml', festival);
	}
	return ids;
}
