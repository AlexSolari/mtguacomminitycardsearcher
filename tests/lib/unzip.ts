// Reads a zip of stored files through its central directory, checking each file's CRC with Bun's own, so the
// tests read what a spreadsheet app would.
export function unzip(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const end = bytes.length - 22;
    if (view.getUint32(end, true) !== 0x06054b50) throw new Error('no end');
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    const files = new Map<string, string>();
    const decoder = new TextDecoder();
    for (let i = 0; i < count; i++) {
        if (view.getUint32(at, true) !== 0x02014b50) throw new Error('entry');
        const crc = view.getUint32(at + 16, true);
        const size = view.getUint32(at + 24, true);
        const nameLength = view.getUint16(at + 28, true);
        const offset = view.getUint32(at + 42, true);
        const name = decoder.decode(
            bytes.subarray(at + 46, at + 46 + nameLength)
        );
        if (view.getUint32(offset, true) !== 0x04034b50) throw new Error(name);
        const start = offset + 30 + view.getUint16(offset + 26, true);
        const data = bytes.subarray(start, start + size);
        if (Bun.hash.crc32(data) !== crc) throw new Error(`crc ${name}`);
        files.set(name, decoder.decode(data));
        at += 46 + nameLength;
    }
    return files;
}
