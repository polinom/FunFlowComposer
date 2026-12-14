const int = (n,len)=>Buffer.from(Array.from({length:len},(_,i)=>n >>> (8*(len-i-1))))
function vlq(n) {
    if (n<0 || n>0xfffffff) throw Error('Invalid MIDI time')
    const bytes = [n & 127]
    while ((n >>>= 7)) bytes.unshift(128 | (n & 127))
    return bytes
}
function chunk(name,body) {
    return Buffer.concat([Buffer.from(name),int(body.length,4),Buffer.from(body)])
}

export function midi({bpm,tracks}) {
    if(!tracks.length) throw Error('No note regions to export')
    const histogram = Array(12).fill(0)
    const parts = tracks.map(({label,notes},i)=>{
        const channel = i%15 + (i%15>=9?1:0)
        const events = []
        for(const [start,length,pitch,velocity] of notes) {
            histogram[pitch%12]+=length*velocity
            events.push([start,144+channel,pitch,Math.max(1,Math.min(127,Math.round(velocity*127)))],
                [start+Math.max(1,length),128+channel,pitch,0])
        }
        events.sort((a,b)=>a[0]-b[0] || a[1]-b[1])
        const name = Buffer.from(label)
        const bytes = [0,255,3,...vlq(name.length),...name]
        let last = 0
        for(const [at,...event] of events) {
            bytes.push(...vlq(at-last),...event)
            last = at
        }
        return chunk('MTrk',[...bytes,0,255,47,0])
    })
    const bytes = Buffer.concat([chunk('MThd',[0,1,...int(parts.length+1,2),...int(960,2)]),
        chunk('MTrk',[0,255,81,3,...int(Math.round(60000000/bpm),3),0,255,47,0]),...parts])
    // Krumhansl-Kessler profiles, weighted by duration and velocity.
    const candidates = []
    const centered = x=>x.map(v=>v-x.reduce((a,b)=>a+b,0)/12)
    const norm = x=>Math.hypot(...x)
    const h = centered(histogram)
    for(const [mode,profile] of Object.entries({
        major:[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],
        minor:[6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17]})) {
        const p = centered(profile)
        if(norm(h)<1e-8) continue
        for(const [root,key] of 'C C# D Eb E F F# G Ab A Bb B'.split(' ').entries()) {
            const correlation = p.reduce((s,v,j)=>s+v*h[(root+j)%12],0)/(norm(p)*norm(h))
            candidates.push({key:key+' '+mode,correlation})
        }
    }
    return {bytes,keys:candidates.sort((a,b)=>b.correlation-a.correlation).slice(0,3)}
}

export function arrange(score,bpm=score.bpm) {
    if(!score.parts.some(p=>p.notes.length) || score.truncated) throw Error('Empty or truncated score. Review ABC first.')
    if(!Number.isFinite(bpm) || bpm<=0) throw Error('Invalid score tempo')
    return `const p=await openDAW.getProject()
p.bpm=${bpm}
const parts=${JSON.stringify(score.parts)}
const created=[]
for(const part of parts){
    if(!part.notes.length) continue
    const u=p.addInstrumentUnit("Vaporisateur",{label:part.name,volume:-15},{attack:0.01,decay:0.2,sustain:0.28,release:0.25,cutoff:2300})
    const notes=part.notes.map(([t,d,pitch])=>({position:Math.round(t*960),duration:Math.max(1,Math.round(d*960)),pitch,velocity:0.65}))
    const duration=Math.max(...notes.map(n=>n.position+n.duration))
    p.duration=Math.max(p.duration,duration)
    u.noteTracks[0].addRegion({duration,loopDuration:duration}).addEvents(notes)
    created.push({id:u.uuid,notes:notes.length})
}
return created`
}

export function player(name,revision,report) {
    const mix=report.targets[0]
    return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name} · FunFlow</title>
<style>body{background:#141621;color:#eef1ff;font:17px/1.6 system-ui;margin:10vh auto;max-width:640px;padding:1.5rem}
a,small{color:#80edca}h1{overflow-wrap:anywhere;line-height:1.15;font-size:3rem}audio{width:100%}section{border-top:1px solid #424558;margin-top:2rem}a{display:inline-block;margin-right:1rem}</style>
<small>FUNFLOW / LOCAL &nbsp; · &nbsp; REVISION ${revision}</small><h1>${name}</h1>
<audio controls src="mix.wav"></audio><p>${mix.durationSeconds.toFixed(1)} s · ${mix.integratedLufs?.toFixed(1) ?? '—'} LUFS · 48 kHz</p>
<a download href="${encodeURIComponent(name)}.odb">Save editable project</a><a href="mix.wav" download>Save WAV</a><a href="mix.json">Analysis</a>
<section><h2>Keep editing</h2>Open <a href="https://opendaw.studio/">openDAW Studio</a>and import the saved .odb file.
<h2>Share a draft</h2>Use <a href="https://opendaw.community/settings/publishing">Community settings</a>to connect Studio. Import the bundle there, then choose Project Info → Upload → Community. Review the draft before publishing.
<p><small>This page stays local. No files are uploaded automatically.</small></p></section></html>`
}
