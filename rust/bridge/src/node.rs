use super::*;
use std::{ffi::c_void, ptr::null_mut};
type Handle = *mut c_void;
type Callback = unsafe extern "C" fn(Handle, Handle) -> Handle;

// Node-API v1. On Unix symbols are supplied by the host executable.
#[cfg_attr(
    windows,
    link(name = "node.exe", kind = "raw-dylib", modifiers = "+verbatim")
)]
extern "C" {
    fn napi_get_cb_info(
        env: Handle,
        info: Handle,
        argc: *mut usize,
        argv: *mut Handle,
        this_arg: *mut Handle,
        data: *mut Handle,
    ) -> i32;
    fn napi_get_value_string_utf8(
        env: Handle,
        v: Handle,
        buf: *mut u8,
        len: usize,
        written: *mut usize,
    ) -> i32;
    fn napi_create_string_utf8(env: Handle, p: *const u8, len: usize, out: *mut Handle) -> i32;
    fn napi_create_function(
        env: Handle,
        name: *const u8,
        len: usize,
        cb: Callback,
        data: Handle,
        out: *mut Handle,
    ) -> i32;
    fn napi_set_named_property(env: Handle, obj: Handle, name: *const u8, value: Handle) -> i32;
    fn napi_throw_type_error(env: Handle, code: *const u8, msg: *const u8) -> i32;
}

unsafe fn read(env: Handle, v: Handle) -> Option<String> {
    let mut n = 0;
    if napi_get_value_string_utf8(env, v, null_mut(), 0, &mut n) != 0 || n > 64 * 1024 * 1024 {
        return None;
    }
    let mut bytes = vec![0; n + 1];
    if napi_get_value_string_utf8(env, v, bytes.as_mut_ptr(), bytes.len(), &mut n) != 0 {
        return None;
    }
    bytes.truncate(n);
    String::from_utf8(bytes).ok()
}

unsafe fn run(env: Handle, info: Handle) -> Option<Handle> {
    let mut args = [null_mut(); 2];
    let mut n = args.len();
    if napi_get_cb_info(env, info, &mut n, args.as_mut_ptr(), null_mut(), null_mut()) != 0 || n != 2
    {
        return None;
    }
    let result = dispatch(
        &read(env, args[0])?,
        serde_json::from_str(&read(env, args[1])?).ok()?,
    )?
    .to_string();
    let mut out = null_mut();
    (napi_create_string_utf8(env, result.as_ptr(), result.len(), &mut out) == 0).then_some(out)
}

unsafe extern "C" fn invoke(env: Handle, info: Handle) -> Handle {
    if let Some(out) = run(env, info) {
        return out;
    }
    napi_throw_type_error(
        env,
        null_mut(),
        c"Invalid roco operation or JSON arguments".as_ptr().cast(),
    );
    null_mut()
}

#[no_mangle]
pub unsafe extern "C" fn napi_register_module_v1(env: Handle, exports: Handle) -> Handle {
    let mut func = null_mut();
    let name = c"invoke".as_ptr().cast();
    if napi_create_function(env, name, 6, invoke, null_mut(), &mut func) != 0
        || napi_set_named_property(env, exports, name, func) != 0
    {
        return null_mut();
    }
    exports
}
