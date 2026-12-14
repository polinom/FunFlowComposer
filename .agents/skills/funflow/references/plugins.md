# Building a sound

## Editable internal devices

See examples/color.js for a working effect. Add a Werkstatt after the target instrument, assign fx.code and return parameter labels. Use leading // @label and // @param drive 0.32 directives to expose automatable controls. For ranges use e.g. // @param cutoff 800 40 16000 exp Hz. Keep names stable. In class Processor implement paramChanged(label,value), reset for transport changes, and process(io,block). Read io.src[channel][i] and write both io.out channels from block.s0 inclusive to block.s1 exclusive. Preserve state across blocks. Smooth sensitive parameter changes. Avoid allocating, logging, or fetching in process.

For an instrument use addInstrumentUnit("Apparat") and set unit.instrument.code. Implement noteOn(pitch,velocity,cent,id), noteOff(id), reset(), paramChanged(label,value) and process(output,block). Track voices by id, handle release and voice stealing, write stereo output and keep phase continuous. For event transformations use Spielwerk with generator *process(block, events). Verify exact device and event signatures against the installed API and Studio device manual. Test bypass, silence, automation extremes, note releases and repeated playback. Compare rendered audio before and after. Internal device code travels in the project.

## CLAP and WebCLAP

Copy plugins/velvet as a starting point. Give each plugin a stable unique reverse-domain ID, name and version. Adapt the descriptor, ports, process callback and tests. Velvet is a fixed stereo effect. For knobs implement clap.params with persistent numeric IDs, ranges and defaults, flush and sample-offset event handling in process, and clap.state for recall. Keep state per instance. No blocking I/O, locks or allocation on the audio thread. Use the pinned clap-sys bindings. Update the build script and verifier if you rename the crate, add ports or change the host requirements.

Run npm run plugin with stable Rust, wasm32-wasip1 and Python 3. Check the tests, exports, entry point, factory, instance, audio ports and archive. Add optional local UI resources under velvet.wclap before packing. Keep the bundle directory clean, licensed and self-contained. For a desktop CLAP build the cdylib for the native target and package for that host's platform. Studio uses WebCLAP.

In Studio add WebCLAP → Load Plugin → Import WebCLAP and choose plugins/build/velvet.wclap.tar.gz. Check A/B, CPU, sample rate, saved state and reopen in a fresh profile. Export Bundle again from Studio. Inspect wclap/ entries in that .odb before claiming portability. Headless scripts cannot select external plugins and the renderer bypasses WebCLAP. Prefer an internal implementation if preview parity matters. Never claim a successful Studio import based only on the module test.
