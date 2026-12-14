import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {z} from 'zod'
import {execFile, execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'

const server = new McpServer({name:'funflow', version:'0.1.0'})
const string = z.string().min(1)
const positive = z.number().positive()
const time = z.number().nonnegative()
const revision = positive.int()
const project = {project:string,expectedRevision:revision.optional()}
const seed = time.int().max(2147483647).optional()
const wav = {path:string.regex(/\.wav$/i)}
const seconds = {fromSeconds:time.optional(), toSeconds:positive.optional()}

function run(action, name, options) {
    return new Promise((resolve,reject)=>{
        const child = execFile(process.execPath,[join(import.meta.dirname,'main.mjs'),action,name,'-'],
            {maxBuffer:32*1024**2,timeout:1900000}, (err,out,stderr)=>{
                if(err) return reject(Error(stderr.slice(-1500) || err.message))
                try {resolve(JSON.parse(out))} catch(e) {reject(e)}
            })
        child.stdin.on('error',reject)
        child.stdin.end(JSON.stringify(options))
    })
}

function tool(action, description, schema=project) {
    server.registerTool(action,{description,inputSchema:schema},async (args)=>{
        try {
            const {project:name='-',...input} = args
            const preview = action==='listen'
            const result = preview ? await run('render',name,{expectedRevision:input.expectedRevision,
                range:{fromSeconds:input.start,toSeconds:input.start+input.duration}}) : await run(action,name,input)
            const content = [{type:'text',text:JSON.stringify(result)}]
            if(preview) {
                const tmp = mkdtempSync(join(tmpdir(),'ff-listen-'))
                try {
                    const path = join(tmp,'clip.wav')
                    execFileSync('ffmpeg',['-v','error','-i',result.paths[0],'-ac','1','-ar','24000','-c:a','pcm_s16le',path])
                    content.push({type:'audio',mimeType:'audio/wav',data:readFileSync(path,'base64')})
                } finally {rmSync(tmp,{recursive:true,force:true})}
            }
            return {content}
        } catch(e) {return {isError:true,content:[{type:'text',text:e.message}]}}
    })
}
tool('doctor','Check runtime and model installations',{})
tool('list','List local projects',{})
tool('api','Read the openDAW scripting reference a page at a time',{page:time.int().default(0)})
tool('create','Start a blank project',{project:string})
tool('state','Inspect current revision, tempo, audio units, tracks and samples')
tool('history','List saved revisions')
tool('checkpoint','Save a named revision',{...project,message:string})
tool('restore','Copy an earlier revision into a new head',{...project,revision})
tool('script','Run trusted JS against await openDAW.getProject(). Use dryRun before complex edits.',
    {...project,code:string,dryRun:z.boolean().optional(),message:string.optional()})
tool('score','Generate a local YuE2 ABC score with beat-based parts. Does not edit the project.',
    {...project,style:string.max(400),lyrics:string.max(4000),seed,cot:z.enum(['full','melody']).optional()})
tool('arrange','Add a saved score by filename as editable synth parts. Sets project BPM.',
    {...project,file:string,bpm:positive.optional()})
tool('sing','Generate SoulX vocal sample from [startBeat,lengthBeats,midi,lyric]. Call place afterwards.',
    {...project,bpm:positive,seed,label:string.optional(),voice:z.enum(['en_prompt','en_target','zh_prompt','zh_target','yue_target']).optional(),
    notes:z.array(z.tuple([time,positive,time.int().max(127),string])).min(1)})
tool('sample','Register an authorized local WAV file',{...project,...wav,label:string.optional(),bpm:positive.optional()})
tool('place','Place a registered sample at a quarter-note offset',{...project,sampleId:string,positionBeats:time.optional(),label:string.optional(),trackId:string.optional()})
tool('notes','Place [startSeconds,endSeconds,midi,velocity01] on new Neon tracks',{...project,positionBeats:time.optional(),
    groups:z.array(z.object({name:string,notes:z.array(z.tuple([time,positive,time.int().max(127),positive.max(1)])).min(1)})).min(1)})
for(const action of ['tempo','stems','transcribe']) tool(action,'Run offline '+action+' on a local WAV',
    {...project,...wav,...(action==='stems'?{}:{range:z.object(seconds).optional()})})
tool('render','Render stereo WAV and measure mix or up to four stems',{...project,audioUnitIds:z.array(string).max(4).optional(),
    range:z.object({...seconds,fromBeat:time.optional(),toBeat:positive.optional()}).optional()})
tool('listen','Return a short mono audio excerpt via ffmpeg. Only use with permission to share audio with the client.',
    {...project,start:time.default(0),duration:positive.max(15).default(10)})
tool('snapshot','Save the raw project graph')
tool('midi','Export note regions to MIDI and estimate likely keys')
tool('bundle','Write an editable .odb locally')
tool('finish','Export bundle, mix, analysis and local player. Always offer Studio and Community draft separately.')
await server.connect(new StdioServerTransport())
