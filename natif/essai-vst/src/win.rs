// Les appels à Windows, regroupés ici.
use std::ffi::c_void;
use std::path::Path;
use std::ptr::{null, null_mut};

use windows_sys::core::BOOL;
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::System::Diagnostics::Debug::*;
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::LibraryLoader::*;
use windows_sys::Win32::System::Registry::*;
use windows_sys::Win32::System::SystemInformation::GetLocalTime;
use windows_sys::Win32::System::Threading::GetCurrentThreadId;
use windows_sys::Win32::UI::HiDpi::*;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

pub fn large(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn texte(tampon: &[u16]) -> String {
    let n = tampon.iter().position(|&c| c == 0).unwrap_or(tampon.len());
    String::from_utf16_lossy(&tampon[..n])
}

pub fn heure() -> String {
    let mut t: SYSTEMTIME = unsafe { std::mem::zeroed() };
    unsafe { GetLocalTime(&mut t) };
    format!("{:02}:{:02}:{:02}.{:03}", t.wHour, t.wMinute, t.wSecond, t.wMilliseconds)
}

fn registre(cle: &str, valeur: &str) -> Option<String> {
    let mut tampon = [0u16; 256];
    let mut taille = (tampon.len() * 2) as u32;
    let r = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            large(cle).as_ptr(),
            large(valeur).as_ptr(),
            RRF_RT_REG_SZ,
            null_mut(),
            tampon.as_mut_ptr() as *mut c_void,
            &mut taille,
        )
    };
    (r == ERROR_SUCCESS).then(|| texte(&tampon).trim().to_string())
}

pub fn version_windows() -> String {
    let cle = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion";
    let build = registre(cle, "CurrentBuildNumber").unwrap_or_default();
    let mut nom = registre(cle, "ProductName").unwrap_or_else(|| "Windows".into());
    // Windows 11 s'annonce encore « Windows 10 » dans cette valeur.
    if build.parse::<u32>().is_ok_and(|b| b >= 22000) {
        nom = nom.replace("Windows 10", "Windows 11");
    }
    format!("{nom} {} (build {build})", registre(cle, "DisplayVersion").unwrap_or_default())
}

pub fn processeur() -> String {
    let nom = registre(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString")
        .unwrap_or_else(|| "inconnu".into());
    let n = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    format!("{nom}, {n} fils d'exécution")
}

pub fn dpi_par_ecran() {
    unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
}

/// Job qui tue les moteurs si la fenêtre de commande disparaît, quelle qu'en soit la cause.
pub struct Job(HANDLE);
unsafe impl Send for Job {}

impl Job {
    pub fn nouveau() -> Option<Job> {
        unsafe {
            let job = CreateJobObjectW(null(), null());
            if job.is_null() {
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const c_void,
                std::mem::size_of_val(&info) as u32,
            );
            Some(Job(job))
        }
    }
    pub fn adopter(&self, processus: std::os::windows::io::RawHandle) -> bool {
        unsafe { AssignProcessToJobObject(self.0, processus as HANDLE) != 0 }
    }
}

unsafe extern "system" fn filtre(info: *const EXCEPTION_POINTERS) -> i32 {
    let mut code = 0u32;
    let mut adresse = null_mut();
    if !info.is_null() && !(*info).ExceptionRecord.is_null() {
        let r = &*(*info).ExceptionRecord;
        code = r.ExceptionCode as u32;
        adresse = r.ExceptionAddress;
    }
    let mut module: HMODULE = null_mut();
    let mut nom = [0u16; 512];
    let trouve = GetModuleHandleExW(
        GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
        adresse as *const u16,
        &mut module,
    ) != 0;
    if trouve {
        GetModuleFileNameW(module, nom.as_mut_ptr(), nom.len() as u32);
    }
    crate::journal::noter(
        "moteur",
        &format!(
            "PLANTAGE : exception 0x{code:08X} à l'adresse {adresse:p} (décalage 0x{:X}), module : {}",
            (adresse as usize).wrapping_sub(module as usize),
            if trouve { texte(&nom) } else { "inconnu".into() }
        ),
    );
    1 // EXCEPTION_EXECUTE_HANDLER : le processus s'arrête avec ce code.
}

pub fn noter_les_plantages() {
    unsafe {
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
        SetUnhandledExceptionFilter(Some(filtre));
    }
    std::panic::set_hook(Box::new(|p| crate::journal::noter("moteur", &format!("PANIQUE : {p}"))));
}

/// Violation d'accès volontaire.
pub fn planter() {
    let p = std::hint::black_box(16usize) as *mut u32;
    unsafe { p.write_volatile(1) };
}

/// Fenêtre de plugin créée par ce fil (classe posée par vst3-host).
pub fn fenetre_plugin() -> Option<HWND> {
    unsafe extern "system" fn voir(h: HWND, l: LPARAM) -> BOOL {
        let mut classe = [0u16; 64];
        GetClassNameW(h, classe.as_mut_ptr(), 64);
        if texte(&classe) == "VST3PluginWindow" && IsWindowVisible(h) != 0 {
            *(l as *mut HWND) = h;
            return 0;
        }
        1
    }
    let mut trouve: HWND = null_mut();
    unsafe { EnumThreadWindows(GetCurrentThreadId(), Some(voir), &mut trouve as *mut _ as LPARAM) };
    (!trouve.is_null()).then_some(trouve)
}

pub fn mettre_devant(h: HWND, au_coin: bool) {
    unsafe {
        ShowWindow(h, SW_RESTORE);
        if au_coin {
            SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOSIZE | SWP_SHOWWINDOW);
        }
        BringWindowToTop(h);
        SetForegroundWindow(h);
    }
}

/// Zone intérieure d'une fenêtre en coordonnées écran : x, y, largeur, hauteur.
pub fn zone_interieure(h: HWND) -> Option<[i32; 4]> {
    unsafe {
        let mut r: RECT = std::mem::zeroed();
        let mut p = POINT { x: 0, y: 0 };
        if GetClientRect(h, &mut r) == 0 || ClientToScreen(h, &mut p) == 0 {
            return None;
        }
        Some([p.x, p.y, r.right, r.bottom])
    }
}

/// Première fenêtre visible et titrée d'un processus.
pub fn fenetre_du_processus(pid: u32) -> Option<HWND> {
    struct Recherche(u32, HWND);
    unsafe extern "system" fn voir(h: HWND, l: LPARAM) -> BOOL {
        let r = &mut *(l as *mut Recherche);
        let mut pid = 0;
        GetWindowThreadProcessId(h, &mut pid);
        if pid == r.0 && IsWindowVisible(h) != 0 && GetWindowTextLengthW(h) > 0 {
            r.1 = h;
            return 0;
        }
        1
    }
    let mut r = Recherche(pid, null_mut());
    unsafe { EnumWindows(Some(voir), &mut r as *mut _ as LPARAM) };
    (!r.1.is_null()).then_some(r.1)
}

pub fn processus_au_premier_plan() -> u32 {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), &mut pid) };
    pid
}

pub fn autoriser_premier_plan(pid: u32) {
    unsafe { AllowSetForegroundWindow(pid) };
}

/// La touche à cette position physique est-elle enfoncée ? Le code de position est traduit
/// selon la disposition active, donc un clavier AZERTY se joue aux mêmes places.
pub fn touche_enfoncee(position: u32) -> bool {
    unsafe {
        let vk = MapVirtualKeyW(position, MAPVK_VSC_TO_VK_EX);
        vk != 0 && (GetAsyncKeyState(vk as i32) as u16 & 0x8000) != 0
    }
}

pub fn ctrl_ou_alt() -> bool {
    unsafe {
        [VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN]
            .iter()
            .any(|&v| (GetAsyncKeyState(v as i32) as u16 & 0x8000) != 0)
    }
}

/// Envoie une frappe par position physique. Rend faux si Windows la refuse.
pub fn frapper(position: u16, relachee: bool) -> bool {
    unsafe {
        let mut e: INPUT = std::mem::zeroed();
        e.r#type = INPUT_KEYBOARD;
        e.Anonymous.ki = KEYBDINPUT {
            wVk: 0,
            wScan: position,
            dwFlags: KEYEVENTF_SCANCODE | if relachee { KEYEVENTF_KEYUP } else { 0 },
            time: 0,
            dwExtraInfo: 0,
        };
        SendInput(1, &e, std::mem::size_of::<INPUT>() as i32) == 1
    }
}

pub struct Image {
    pub largeur: i32,
    pub hauteur: i32,
    pub rvb: Vec<u8>,
}

impl Image {
    pub fn decouper(&self, [x, y, l, h]: [i32; 4]) -> Option<Image> {
        let (x0, y0) = (x.max(0), y.max(0));
        let (x1, y1) = ((x + l).min(self.largeur), (y + h).min(self.hauteur));
        if x1 <= x0 || y1 <= y0 {
            return None;
        }
        let mut rvb = Vec::with_capacity(((x1 - x0) * (y1 - y0) * 3) as usize);
        for ligne in y0..y1 {
            let d = ((ligne * self.largeur + x0) * 3) as usize;
            rvb.extend_from_slice(&self.rvb[d..d + ((x1 - x0) * 3) as usize]);
        }
        Some(Image { largeur: x1 - x0, hauteur: y1 - y0, rvb })
    }

    /// Nombre de couleurs différentes et part de la couleur la plus répandue.
    pub fn variete(&self) -> (usize, f32) {
        let mut c = std::collections::HashMap::<[u8; 3], u32>::new();
        for p in self.rvb.chunks_exact(3) {
            *c.entry([p[0], p[1], p[2]]).or_default() += 1;
        }
        let total = (self.rvb.len() / 3).max(1) as f32;
        (c.len(), c.values().copied().max().unwrap_or(0) as f32 / total)
    }

    pub fn ecrire_png(&self, chemin: &Path) -> Result<(), String> {
        let f = std::fs::File::create(chemin).map_err(|e| e.to_string())?;
        let mut enc = png::Encoder::new(std::io::BufWriter::new(f), self.largeur as u32, self.hauteur as u32);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        let mut w = enc.write_header().map_err(|e| e.to_string())?;
        w.write_image_data(&self.rvb).map_err(|e| e.to_string())
    }
}

/// Copie de l'écran principal.
pub fn capturer_ecran() -> Result<Image, String> {
    unsafe {
        let (l, h) = (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
        let ecran = GetDC(null_mut());
        let memoire = CreateCompatibleDC(ecran);
        let bitmap = CreateCompatibleBitmap(ecran, l, h);
        let ancien = SelectObject(memoire, bitmap);
        let copie = BitBlt(memoire, 0, 0, l, h, ecran, 0, 0, SRCCOPY | CAPTUREBLT);
        SelectObject(memoire, ancien);
        let mut info: BITMAPINFO = std::mem::zeroed();
        info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = l;
        info.bmiHeader.biHeight = -h;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        let mut bgra = vec![0u8; (l * h * 4).max(0) as usize];
        let lignes = GetDIBits(memoire, bitmap, 0, h as u32, bgra.as_mut_ptr() as *mut c_void, &mut info, DIB_RGB_COLORS);
        DeleteObject(bitmap);
        DeleteDC(memoire);
        ReleaseDC(null_mut(), ecran);
        if copie == 0 || lignes == 0 {
            return Err("Windows refuse la copie d'écran".into());
        }
        let rvb = bgra.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0]]).collect();
        Ok(Image { largeur: l, hauteur: h, rvb })
    }
}
