// Synthetic BFRES string table, no game assets.
export function texture(name, id) {
	const strings = name === 'HapTexture.bfres'
		? [`HapTexture${id}`, ...['', '.ftxb'].flatMap(ext => ['A', 'B'].map(team => `M_body_${id}_Team${team}_Alb${ext}`))]
		: [`PanelTexture${id}`, `Panel_${id}`, `Panel_${id}.ftxb`];
	const data = Buffer.alloc(512);
	data.write('FRES');
	data.writeUInt32BE(0x03050003, 4);
	data.writeUInt16BE(0xfeff, 8);
	data.writeUInt32BE(data.length, 12);
	data.writeUInt32BE(64 + 4 - 20, 20);
	data.writeUInt32BE(64 - 28, 28);
	let p = 64;
	for (const text of strings) {
		data.writeUInt32BE(text.length, p);
		data.write(text, p + 4);
		p += 4 + ((text.length + 4) & ~3);
	}
	data.writeUInt32BE(p - 64, 24);
	data.write('untouched 1020 pixel bytes', 300);
	return data;
}
