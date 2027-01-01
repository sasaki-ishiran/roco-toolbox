use super::*;

// Every buffer crossing this ABI belongs to the caller until free(ptr,len).
fn transfer(bytes: Box<[u8]>) -> u64 {
    let len = bytes.len() as u64;
    (len << 32) | Box::into_raw(bytes) as *mut u8 as u64
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    transfer(vec![0; len].into_boxed_slice()) as *mut u8
}

#[no_mangle]
pub unsafe extern "C" fn free(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

#[no_mangle]
pub unsafe extern "C" fn invoke(ptr: *const u8, len: usize) -> u64 {
    let bytes = std::slice::from_raw_parts(ptr, len);
    let Some(result) = serde_json::from_slice::<(String, Value)>(bytes)
        .ok()
        .and_then(|(op, args)| dispatch(&op, args))
    else {
        return 0;
    };
    transfer(result.to_string().into_bytes().into_boxed_slice())
}
