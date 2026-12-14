import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync,spawnSync} from 'node:child_process'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import JSZip from 'jszip'

function workspace(t){
    const dir=mkdtempSync(join(tmpdir(),'music-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    return { ...process.env,FUNFLOW_PROJECTS:dir }
}

test('edit, rollback, custom DSP, MIDI, vocal packaging and history',async t=>{
    const env=workspace(t)
    const run=(action,input={})=>JSON.parse(execFileSync(process.execPath,['cli/main.mjs',action,'Glass',JSON.stringify(input)],
        {env,stdio:['ignore','pipe','pipe']}))
    assert.equal(run('create').revision,1)
    assert.throws(()=>run('create'))
    const path='examples/loop.js'
    assert.equal(run('script',{path,dryRun:true}).revision,1)
    assert.throws(()=>run('script',{code:'(await openDAW.getProject()).bpm=50; throw Error("stop")'}))
    assert.equal(run('state').revision,1)
    run('script',{path,expectedRevision:1})
    assert.throws(()=>run('script',{path,expectedRevision:1}))
    const mix=run('render')
    assert.ok(mix.targets[0].integratedLufs > -50)
    const effect=run('script',{path:'examples/color.js'})
    assert.equal(effect.value.length,2)
    const changed=run('render')
    assert.ok(Math.abs(changed.targets[0].integratedLufs-mix.targets[0].integratedLufs)>0.1)
    const midi=run('midi')
    assert.equal(midi.keys[0].key,'D minor')
    assert.equal(readFileSync(midi.path).toString('ascii',0,4),'MThd')
    const {sample}=run('sample',{path:mix.paths[0],label:'Test audio'})
    run('place',{sampleId:sample.uuid,positionBeats:2})
    const result=run('finish')
    assert.equal(result.offer.length,2)
    assert.match(readFileSync(result.page,'utf8'),/opendaw.community/)
    const zip=await JSZip.loadAsync(readFileSync(result.path),{checkCRC32:true})
    assert.ok(zip.file('project.od'))
    assert.deepEqual(await zip.file('samples/'+sample.uuid+'/audio.wav').async('nodebuffer'),readFileSync(mix.paths[0]))
    assert.ok((await zip.file('samples/'+sample.uuid+'/peaks.bin').async('nodebuffer')).length>0)
    assert.equal(run('restore',{revision:2}).revision,6)
    assert.equal(run('state').samples.length,0)
    assert.equal(run('history').length,6)
    writeFileSync(join(env.FUNFLOW_PROJECTS,'Glass','score-ab.json'),JSON.stringify({bpm:65,parts:[{name:'Lead',notes:[[0,1,60]]}]}))
    assert.equal(run('arrange',{file:'score-ab.json',bpm:125}).value[0].notes,1)
    assert.equal(run('state').bpm,125)
})

test('stdio client can create, script and hear a project',async t=>{
    const env=workspace(t)
    const client=new Client({name:'test',version:'1'})
    await client.connect(new StdioClientTransport({command:process.execPath,args:['cli/mcp.mjs'],env}))
    t.after(()=>client.close())
    const call=async(name,args={})=>{
        const response=await client.callTool({name,arguments:{project:'Demo',...args}})
        assert.ok(!response.isError,response.content[0].text)
        return response.content
    }
    assert.ok((await client.listTools()).tools.some(t=>t.name==='finish'))
    await call('create')
    await call('script',{code:readFileSync('examples/loop.js','utf8')})
    assert.equal(JSON.parse((await call('state'))[0].text).bpm,128)
    if(spawnSync('ffmpeg',['-version']).status===0){
        const [,clip]=await call('listen',{duration:1})
        assert.equal(clip.type,'audio')
        assert.equal(Buffer.from(clip.data,'base64').toString('ascii',0,4),'RIFF')
    } else await call('render')
})
