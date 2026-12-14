import {WavFile} from "@opendaw/lib-dsp"
import {runJob, StemNames} from "./jobs"
import {ModelManifest} from "./manifest"
import {ensureModels} from "./models"

export async function install(kind) {
    if (!Object.hasOwn(ModelManifest,kind)) throw Error("Choose tempo, stems or transcribe")
    const urls = Object.fromEntries(ModelManifest[kind].map(entry => [entry.file, entry.upstream]))
    return {directory: await ensureModels(kind,urls)}
}

export async function infer(kind, bytes, range, write) {
    const audio = WavFile.decodeFloats(Uint8Array.from(bytes).buffer)
    const stemUrls = Object.fromEntries(StemNames.map(name=>[name,name]))
    return runJob({kind,stemUrls,fromSeconds:range.fromSeconds,toSeconds:range.toSeconds,
        maxSeconds:300,modelUrls:{},inputUrl:"",resultUrl:""},audio,write)
}

import {ModelRoot} from "./models"
import {existsSync} from "node:fs"
import {join} from "node:path"
export function installedAudio() {
    return Object.entries(ModelManifest).map(([kind,items])=>{
        const home=join(ModelRoot,kind)
        return {kind,home,installed:items.every(item=>existsSync(join(home,item.file)) && existsSync(join(home,item.file+".sha256")))}
    })
}
