use crate::Res;
use std::{
    ffi::{c_void, OsString},
    os::windows::ffi::{OsStrExt, OsStringExt},
    path::{Path, PathBuf},
};
type Raw = *mut c_void;
extern "C" {
    fn media_open(name: *const u16, p: *mut Raw, length: *mut i64) -> i32;
    fn media_read(p: Raw, v: *mut i16, n: i32, count: *mut i32) -> i32;
    fn media_close(p: Raw);
    fn input_open(pid: u32, p: *mut Raw) -> i32;
    fn input_read(p: Raw, v: *mut i16, n: i32, count: *mut i32) -> i32;
    fn input_close(p: Raw);
    fn call_pid(kind: u32) -> u32;
    fn pick_file(path: *mut u16, len: u32) -> bool;
    fn pick_folder(path: *mut u16, len: u32) -> bool;
    fn open_doc(path: *const u16);
    fn stamp(path: *mut u16, len: i32);
    fn alert(msg: *const u16);
    pub fn init_ui();
}
fn wide(p: &Path) -> Vec<u16> {
    p.as_os_str().encode_wide().chain([0]).collect()
}
fn check(hr: i32, context: &str) -> Res<()> {
    if hr < 0 {
        Err(format!("{context} (0x{hr:08X})").into())
    } else {
        Ok(())
    }
}
pub fn alert_text(t: &str) {
    unsafe { alert(wide(Path::new(t)).as_ptr()) }
}
pub fn open(p: &Path) {
    unsafe { open_doc(wide(p).as_ptr()) }
}
pub fn pick(folder: bool) -> Option<PathBuf> {
    let mut buf = vec![0u16; 32768];
    if unsafe { (if folder { pick_folder } else { pick_file })(buf.as_mut_ptr(), 32768) } {
        Some(OsString::from_wide(&buf[..buf.iter().position(|&s| s == 0)?]).into())
    } else {
        None
    }
}
pub fn date() -> String {
    let mut buf = [0u16; 32];
    unsafe { stamp(buf.as_mut_ptr(), 32) };
    String::from_utf16_lossy(&buf[..19])
}
pub fn pid(kind: u32) -> u32 {
    unsafe { call_pid(kind) }
}
pub fn init() -> Res<()> {
    unsafe {
        windows::Win32::System::WinRT::RoInitialize(
            windows::Win32::System::WinRT::RO_INIT_MULTITHREADED,
        )
    }?;
    Ok(())
}
pub struct Source {
    ptr: Raw,
    pub total: u64,
    live: bool,
}
impl Source {
    pub fn file(p: &Path) -> Res<Self> {
        let mut ptr = std::ptr::null_mut();
        let mut total = 0;
        if !p.is_file() {
            return Err("Выбери локальный файл с аудио.".into());
        }
        check(
            unsafe { media_open(wide(p).as_ptr(), &mut ptr, &mut total) },
            "Не удалось открыть аудио. Проверь форматы Windows или попробуй WAV, M4A, MP3",
        )?;
        Ok(Self {
            ptr,
            total: total.max(0) as u64,
            live: false,
        })
    }
    pub fn input(pid: u32) -> Res<Self> {
        let mut ptr = std::ptr::null_mut();
        check(
            unsafe { input_open(pid, &mut ptr) },
            if pid == 0 {
                "Нет доступа к микрофону связи. Проверь устройство и разрешения Windows"
            } else {
                "Не удалось подключиться к звонку. Нужна Windows 11 и открытое приложение"
            },
        )?;
        Ok(Self {
            ptr,
            total: 0,
            live: true,
        })
    }
    pub fn read(&mut self, buf: &mut [i16]) -> Res<usize> {
        let mut n = 0;
        check(
            unsafe {
                (if self.live { input_read } else { media_read })(
                    self.ptr,
                    buf.as_mut_ptr(),
                    buf.len() as i32,
                    &mut n,
                )
            },
            if self.live {
                "Устройство отключено или приложение звонка закрыто"
            } else {
                "Ошибка чтения аудио"
            },
        )?;
        Ok(n as usize)
    }
}
impl Drop for Source {
    fn drop(&mut self) {
        unsafe { (if self.live { input_close } else { media_close })(self.ptr) }
    }
}
