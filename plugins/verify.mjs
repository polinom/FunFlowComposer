import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const module = await WebAssembly.compile(readFileSync(process.argv[2]))
const names = WebAssembly.Module.exports(module).map(e=>e.name)
for(const name of ['clap_entry','__indirect_function_table','memory','malloc']) assert.ok(names.includes(name),name)
const imports = {}
for(const {module:lib,name} of WebAssembly.Module.imports(module)){
    assert.equal(lib,'wasi_snapshot_preview1')
    ;(imports[lib]??={})[name]=()=>{throw Error('Unexpected WASI call '+name)}
}
const {exports:e}=await WebAssembly.instantiate(module,imports)
const ptr=(address,offset)=>new DataView(e.memory.buffer).getUint32(address+offset,true)
const method=(address,offset)=>e.__indirect_function_table.get(ptr(address,offset))
const str=s=>{
    const b=new TextEncoder().encode(s+'\0')
    const p=e.malloc(b.length)
    new Uint8Array(e.memory.buffer,p,b.length).set(b)
    return p
}
const entry=e.clap_entry.value
assert.equal(method(entry,12)(str('velvet.wclap')),1)
const factory=method(entry,20)(str('clap.plugin-factory'))
assert.equal(method(factory,0)(factory),1)
const desc=method(factory,4)(factory,0)
assert.ok(desc)
const host=e.malloc(64)
new Uint32Array(e.memory.buffer,host,3).set([1,2,2])
const plugin=method(factory,8)(factory,host,ptr(desc,12))
assert.ok(plugin)
assert.ok(method(plugin,8)(plugin))
assert.ok(method(plugin,16)(plugin,48000,1,128))
assert.ok(method(plugin,24)(plugin))
const ports=method(plugin,40)(plugin,str('clap.audio-ports'))
assert.equal(method(ports,0)(plugin,1),1)
method(plugin,28)(plugin)
method(plugin,20)(plugin)
method(plugin,12)(plugin)
method(entry,16)()
