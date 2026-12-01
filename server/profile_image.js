import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { getDataPath } from "./data_paths.js";
import { saveDB } from "./db.js";

export const MAX_PROFILE_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_PROFILE_IMAGE_REQUEST_BYTES = 2_800_000;

const IMAGE_TYPES = new Map([
    ["image/png", { signature: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }],
    ["image/jpeg", { signature: Buffer.from([0xff, 0xd8, 0xff]) }]
]);
const PNG_CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
    let crc = value;
    for (let bit = 0; bit < 8; bit++) {
        crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    return crc >>> 0;
});

export class ProfileImageError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function profileImageDirectory() {
    const directory = getDataPath("profile-images");
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = fs.lstatSync(directory);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error("The profile image directory must be a regular directory.");
    }
    fs.chmodSync(directory, 0o700);
    return directory;
}

function getImageRecord(uname) {
    const record = globalThis.db?.accounts?.[uname]?.profileImage;
    if (record === undefined) { return null; }
    if (record === null || typeof record !== "object" ||
        !/^[a-f0-9]{32}$/.test(record.id) || !IMAGE_TYPES.has(record.contentType)) {
        throw new Error(`The profile image record for ${uname} is invalid.`);
    }
    return record;
}

function getImagePath(id) {
    if (!/^[a-f0-9]{32}$/.test(id)) {
        throw new Error("The profile image identifier is invalid.");
    }
    return path.join(profileImageDirectory(), `${id}.img`);
}

function getImageDimensions(buffer, contentType) {
    if (contentType === "image/png") {
        if (buffer.length < 24 || !buffer.subarray(0, 8).equals(IMAGE_TYPES.get(contentType).signature) ||
            buffer.toString("ascii", 12, 16) !== "IHDR") {
            return null;
        }
        return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }

    let offset = 2;
    const frameMarkers = new Set([
        0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf
    ]);
    while (offset + 4 <= buffer.length) {
        if (buffer[offset] !== 0xff) { return null; }
        while (buffer[offset] === 0xff) { offset++; }
        const marker = buffer[offset++];
        if (marker === 0xda || marker === 0xd9) { break; }
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { continue; }
        if (offset + 2 > buffer.length) { return null; }
        const segmentLength = buffer.readUInt16BE(offset);
        if (segmentLength < 2 || offset + segmentLength > buffer.length) { return null; }
        if (frameMarkers.has(marker)) {
            if (segmentLength < 7) { return null; }
            return {
                height: buffer.readUInt16BE(offset + 3),
                width: buffer.readUInt16BE(offset + 5)
            };
        }
        offset += segmentLength;
    }
    return null;
}

function pngCrc32(buffer, start, end) {
    let crc = 0xffffffff;
    for (let index = start; index < end; index++) {
        crc = PNG_CRC_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function hasValidPngChunks(buffer) {
    let offset = 8;
    let hasHeader = false;
    let hasData = false;
    while (offset + 12 <= buffer.length) {
        const length = buffer.readUInt32BE(offset);
        const dataEnd = offset + 8 + length;
        const chunkEnd = dataEnd + 4;
        if (chunkEnd > buffer.length) { return false; }

        const type = buffer.toString("ascii", offset + 4, offset + 8);
        const storedCrc = buffer.readUInt32BE(dataEnd);
        if (pngCrc32(buffer, offset + 4, dataEnd) !== storedCrc) { return false; }
        if (type === "IHDR") {
            if (hasHeader || offset !== 8 || length !== 13) { return false; }
            hasHeader = true;
        } else if (type === "IDAT") {
            if (!hasHeader) { return false; }
            hasData = true;
        } else if (type === "IEND") {
            return length === 0 && hasHeader && hasData && chunkEnd === buffer.length;
        }
        offset = chunkEnd;
    }
    return false;
}

function validateImage(buffer, contentType) {
    const { signature } = IMAGE_TYPES.get(contentType);
    if (buffer.length < signature.length || !buffer.subarray(0, signature.length).equals(signature)) {
        throw new ProfileImageError(400, "The file contents do not match a PNG or JPEG image.");
    }
    if (contentType === "image/png" && !hasValidPngChunks(buffer)) {
        throw new ProfileImageError(400, "The PNG image data is invalid.");
    }
    if (contentType === "image/jpeg" &&
        (buffer.length < 4 || buffer[buffer.length - 2] !== 0xff || buffer[buffer.length - 1] !== 0xd9)) {
        throw new ProfileImageError(400, "The JPEG image data is invalid.");
    }
    const dimensions = getImageDimensions(buffer, contentType);
    if (!dimensions || dimensions.width < 1 || dimensions.height < 1 ||
        dimensions.width > 4096 || dimensions.height > 4096 ||
        dimensions.width * dimensions.height > 16_777_216) {
        throw new ProfileImageError(400, "The image must have valid dimensions no larger than 4096 by 4096.");
    }
}

function parseDataUrl(dataUrl) {
    if (typeof dataUrl !== "string") {
        throw new ProfileImageError(400, "Choose a PNG or JPEG image to upload.");
    }
    const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
    if (!match) {
        throw new ProfileImageError(400, "Choose a PNG or JPEG image to upload.");
    }
    const [, contentType, base64] = match;
    const buffer = Buffer.from(base64, "base64");
    if (buffer.length > MAX_PROFILE_IMAGE_BYTES) {
        throw new ProfileImageError(413, "Profile pictures must be 2 MB or smaller.");
    }
    if (buffer.length === 0 || buffer.toString("base64") !== base64) {
        throw new ProfileImageError(400, "The uploaded image data is invalid.");
    }
    validateImage(buffer, contentType);
    return { buffer, contentType };
}

function writeImageAtomically(id, buffer) {
    const directory = profileImageDirectory();
    const filePath = path.join(directory, `${id}.img`);
    const tempPath = path.join(directory, `${id}.${process.pid}.${crypto.randomUUID()}.tmp`);
    let fd;
    try {
        fd = fs.openSync(tempPath, "wx", 0o600);
        fs.writeFileSync(fd, buffer);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        fs.renameSync(tempPath, filePath);
    } finally {
        if (fd !== undefined) { fs.closeSync(fd); }
        if (fs.existsSync(tempPath)) { fs.unlinkSync(tempPath); }
    }
    return filePath;
}

function removeImageFile(record) {
    if (!record) { return; }
    const filePath = getImagePath(record.id);
    if (!fs.existsSync(filePath)) { return; }
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error("A profile image must be a regular, non-symlink file.");
    }
    fs.unlinkSync(filePath);
}

export function getProfileImageVersion(uname) {
    const record = getImageRecord(uname);
    return record?.id ?? null;
}

export function saveProfileImage(uname, dataUrl) {
    const { buffer, contentType } = parseDataUrl(dataUrl);
    const previousRecord = getImageRecord(uname);
    const id = crypto.randomBytes(16).toString("hex");
    const filePath = writeImageAtomically(id, buffer);
    globalThis.db.accounts[uname].profileImage = { id, contentType };
    try {
        saveDB();
    } catch (error) {
        fs.unlinkSync(filePath);
        throw error;
    }
    removeImageFile(previousRecord);
    return id;
}

export function removeProfileImage(uname) {
    const previousRecord = getImageRecord(uname);
    if (!previousRecord) { return false; }
    delete globalThis.db.accounts[uname].profileImage;
    saveDB();
    removeImageFile(previousRecord);
    return true;
}

export function readProfileImage(uname, version) {
    const record = getImageRecord(uname);
    if (!record || record.id !== version) { return null; }
    const filePath = getImagePath(record.id);
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error("A profile image must be a regular, non-symlink file.");
    }
    return {
        contentType: record.contentType,
        data: fs.readFileSync(filePath)
    };
}

export function removeAllProfileImages() {
    let removedAny = false;
    for (const account of Object.values(globalThis.db?.accounts || {})) {
        if (account.profileImage !== undefined) {
            delete account.profileImage;
            removedAny = true;
        }
    }
    if (removedAny) { saveDB(); }
    const directory = getDataPath("profile-images");
    if (fs.existsSync(directory)) {
        const stat = fs.lstatSync(directory);
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
            throw new Error("The profile image directory must be a regular directory.");
        }
        fs.rmSync(directory, { recursive: true });
    }
}
