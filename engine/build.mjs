import {build} from "esbuild"
import {cpSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs"
import {createRequire} from "node:module"
import * as path from "node:path"
import {fileURLToPath} from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))
const dist = path.join(here, "dist")
const wasm = path.join(here, "../node_modules/@opendaw/studio-core-wasm/dist/wasm")
rmSync(dist, {recursive: true, force: true})
await build({
    alias: {"@funflow/inference-lib": "../workers/audio/lib", "onnxruntime-web/webgpu":"../workers/audio/webgpu-shim.ts"},
    external: ["onnxruntime-node"],
    entryPoints: {audio:"../workers/audio/local.ts", handler: "src/handler.ts", score: "src/score.ts", sandbox: "src/sandbox.ts"},
    outdir: dist, outExtension: {".js": ".mjs"}, bundle: true, platform: "node", format: "esm", target: "node22",
    banner: {js: "import {createRequire as __createRequire} from 'node:module'; const require = __createRequire(import.meta.url);"},
    logLevel: "warning", absWorkingDir: here
})
mkdirSync(path.join(dist, "wasm"), {recursive: true})
cpSync(path.join(wasm, "engine.wasm"), path.join(dist, "wasm", "engine.wasm"))
cpSync(path.join(wasm, "plugins"), path.join(dist, "wasm", "plugins"), {recursive: true})
cpSync(createRequire(import.meta.url).resolve("@opendaw/nam-wasm/nam.wasm"), path.join(dist, "wasm", "nam.wasm"))
const declarations = readFileSync(path.join(here, "../node_modules/@opendaw/studio-scripting/src/api.declaration.d.ts"), "utf8")
writeFileSync(path.join(dist, "script-api.d.ts.txt"), declarations)
console.log(`built ${dist}`)
