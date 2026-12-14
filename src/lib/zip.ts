// A minimal zip writer for the .xlsx export: files are stored, not compressed (a few kilobytes of XML), so it needs
// no dependency. Browser-only, pure.

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});

export function crc32(bytes: Uint8Array) {
    let crc = 0xffffffff;
    for (const b of bytes) crc = CRC_TABLE[(crc ^ b) & 0xff]! ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

// 1980-01-01 00:00, the earliest DOS date: the files carry no meaningful time
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const UTF8_NAMES = 0x0800;

export function zip(files: { name: string; data: Uint8Array }[]) {
    const encoder = new TextEncoder();
    const local: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;

    for (const file of files) {
        const name = encoder.encode(file.name);
        const crc = crc32(file.data);
        // the fields the local header and the central directory share, from "version needed" to the name's length
        const common = (view: DataView, at: number) => {
            view.setUint16(at, 20, true);
            view.setUint16(at + 2, UTF8_NAMES, true);
            view.setUint16(at + 4, 0, true); // stored
            view.setUint16(at + 6, 0, true);
            view.setUint16(at + 8, DOS_DATE, true);
            view.setUint32(at + 10, crc, true);
            view.setUint32(at + 14, file.data.length, true);
            view.setUint32(at + 18, file.data.length, true);
            view.setUint16(at + 22, name.length, true);
        };

        const header = new Uint8Array(30 + name.length);
        const h = new DataView(header.buffer);
        h.setUint32(0, 0x04034b50, true);
        common(h, 4);
        header.set(name, 30);
        local.push(header, file.data);

        const entry = new Uint8Array(46 + name.length);
        const e = new DataView(entry.buffer);
        e.setUint32(0, 0x02014b50, true);
        e.setUint16(4, 20, true);
        common(e, 6);
        e.setUint32(42, offset, true);
        entry.set(name, 46);
        central.push(entry);

        offset += header.length + file.data.length;
    }

    const size = central.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22);
    const v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, files.length, true);
    v.setUint16(10, files.length, true);
    v.setUint32(12, size, true);
    v.setUint32(16, offset, true);

    const parts = [...local, ...central, end];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
}
