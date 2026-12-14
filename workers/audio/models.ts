import {homedir} from "node:os"
import {randomUUID} from "node:crypto"
import {createHash} from "node:crypto"
import {createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from "node:fs"
import * as path from "node:path"
import {Readable, Transform} from "node:stream"
import {pipeline} from "node:stream/promises"
import {isDefined} from "@opendaw/lib-std"
import {ModelKind, ModelManifest} from "./manifest"

export const ModelRoot = process.env.FUNFLOW_MODEL_DIR ?? path.join(homedir(),".funflow","models")

const download = async (url: string, target: string, sha256: string): Promise<void> => {
    const response = await fetch(url)
    if (!response.ok || !isDefined(response.body)) {throw new Error(`Model download failed (${response.status})`)}
    const hash = createHash("sha256")
    const partial = `${target}.${randomUUID()}.partial`
    const tap = new Transform({transform: (chunk: Buffer, _encoding, callback) => {hash.update(chunk); callback(null, chunk)}})
    await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), tap, createWriteStream(partial))
    const digest = hash.digest("hex")
    if (digest !== sha256) {
        rmSync(partial, {force: true})
        throw new Error(`Model checksum mismatch for ${path.basename(target)}`)
    }
    renameSync(partial, target)
    writeFileSync(`${target}.sha256`, sha256)
}

export const ensureModels = async (kind: ModelKind, urls: Readonly<Record<string, string>>): Promise<string> => {
    const directory = path.join(ModelRoot, kind)
    mkdirSync(directory, {recursive: true})
    for (const {file, sha256} of ModelManifest[kind]) {
        const target = path.join(directory, file)
        const marker = `${target}.sha256`
        if (existsSync(target) && existsSync(marker) && readFileSync(marker, "utf8") === sha256) {continue}
        const url = urls[file]
        if (!isDefined(url)) {throw new Error(`Missing ${file}. Run node cli/main.mjs install ${kind}`)}
        await download(url, target, sha256)
    }
    return directory
}
