// A stateless stereo effect. No allocation or host calls in process().
use clap_sys::{
    entry::*, ext::audio_ports::*, factory::plugin_factory::*, host::clap_host, plugin::*,
    process::*, version::*,
};
use std::{
    ffi::{c_char, c_void, CStr},
    ptr::{null, null_mut},
};
type P = *const clap_plugin;

static DESC: clap_plugin_descriptor = clap_plugin_descriptor {
    clap_version: CLAP_VERSION,
    id: c"io.github.polinom.funflow.velvet".as_ptr(),
    name: c"Velvet".as_ptr(),
    vendor: c"FunFlow".as_ptr(),
    url: c"".as_ptr(),
    manual_url: c"".as_ptr(),
    support_url: c"".as_ptr(),
    version: c"0.1.0".as_ptr(),
    description: c"Stereo soft clipper".as_ptr(),
    features: [
        c"audio-effect".as_ptr(),
        c"distortion".as_ptr(),
        c"stereo".as_ptr(),
        null(),
    ]
    .as_ptr(),
};
unsafe extern "C" fn count(_: P, _: bool) -> u32 {
    1
}
unsafe extern "C" fn port(_: P, index: u32, input: bool, out: *mut clap_audio_port_info) -> bool {
    if index != 0 || out.is_null() {
        return false;
    }
    let mut info = clap_audio_port_info {
        id: 0,
        name: [0; 256],
        flags: CLAP_AUDIO_PORT_IS_MAIN,
        channel_count: 2,
        port_type: CLAP_PORT_STEREO.as_ptr(),
        in_place_pair: 0,
    };
    let label: &[u8] = if input { b"Input" } else { b"Output" };
    for (d, s) in info.name.iter_mut().zip(label) {
        *d = *s as c_char
    }
    out.write(info);
    true
}
static PORTS: clap_plugin_audio_ports = clap_plugin_audio_ports {
    count: Some(count),
    get: Some(port),
};
unsafe extern "C" fn extension(_: P, id: *const c_char) -> *const c_void {
    if CStr::from_ptr(id) == CLAP_EXT_AUDIO_PORTS {
        (&PORTS as *const clap_plugin_audio_ports).cast()
    } else {
        null()
    }
}
fn color(x: f32) -> f32 {
    (1.6 * x).tanh() * 0.8
}
unsafe extern "C" fn process(_: P, p: *const clap_process) -> clap_process_status {
    let block = &*p;
    if block.audio_inputs_count != 1 || block.audio_outputs_count != 1 {
        return CLAP_PROCESS_ERROR;
    }
    let src = &*block.audio_inputs;
    let dst = &mut *block.audio_outputs;
    if src.channel_count != 2
        || dst.channel_count != 2
        || src.data32.is_null()
        || dst.data32.is_null()
    {
        return CLAP_PROCESS_ERROR;
    }
    dst.constant_mask = 0;
    for ch in 0..2 {
        let a = *src.data32.add(ch);
        let b = *dst.data32.add(ch);
        for i in 0..block.frames_count as usize {
            *b.add(i) = color(*a.add(i));
        }
    }
    CLAP_PROCESS_CONTINUE
}
unsafe extern "C" fn yes(_: P) -> bool {
    true
}
unsafe extern "C" fn noop(_: P) {}
unsafe extern "C" fn activate(_: P, _: f64, _: u32, _: u32) -> bool {
    true
}
unsafe extern "C" fn destroy(p: P) {
    drop(Box::from_raw(p.cast_mut()))
}
type F = *const clap_plugin_factory;
unsafe extern "C" fn create(_: F, host: *const clap_host, id: *const c_char) -> P {
    if host.is_null()
        || !clap_version_is_compatible((*host).clap_version)
        || CStr::from_ptr(id) != CStr::from_ptr(DESC.id)
    {
        return null();
    }
    Box::into_raw(Box::new(clap_plugin {
        desc: &DESC,
        plugin_data: null_mut(),
        init: Some(yes),
        destroy: Some(destroy),
        activate: Some(activate),
        deactivate: Some(noop),
        start_processing: Some(yes),
        stop_processing: Some(noop),
        reset: Some(noop),
        process: Some(process),
        get_extension: Some(extension),
        on_main_thread: Some(noop),
    }))
}
unsafe extern "C" fn size(_: F) -> u32 {
    1
}
unsafe extern "C" fn descriptor(_: F, i: u32) -> *const clap_plugin_descriptor {
    if i == 0 {
        &DESC
    } else {
        null()
    }
}
static FACTORY: clap_plugin_factory = clap_plugin_factory {
    get_plugin_count: Some(size),
    get_plugin_descriptor: Some(descriptor),
    create_plugin: Some(create),
};
unsafe extern "C" fn factory(id: *const c_char) -> *const c_void {
    if CStr::from_ptr(id) == CLAP_PLUGIN_FACTORY_ID {
        (&FACTORY as F).cast()
    } else {
        null()
    }
}
unsafe extern "C" fn init(_: *const c_char) -> bool {
    true
}
unsafe extern "C" fn deinit() {}
#[no_mangle]
pub static clap_entry: clap_plugin_entry = clap_plugin_entry {
    clap_version: CLAP_VERSION,
    init: Some(init),
    deinit: Some(deinit),
    get_factory: Some(factory),
};

#[test]
fn bounded_and_symmetric() {
    for x in [0.0, 0.1, 0.5, 1.0, 10.0] {
        assert_eq!(color(-x), -color(x));
        assert!(color(x).abs() <= 0.8);
    }
}
