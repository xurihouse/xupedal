// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Xupedal.exe: the desktop app's window. It starts the web server (webapp.py,
// the same one the Pi runs; it starts the engine, xupedal-engine.exe) without
// a console, on free ports of this computer only, and shows the page in a
// WebView2 window (the Edge engine built into Windows). Closing the window asks
// the web server to stop (it saves the board), then ends everything it started:
// both run in a Windows job object that dies with this process.
// While they start, the window shows web/splash.html (the loading window), whose
// status line follows the server's log; the title bar takes the page's colour.
//
// Development layout: Xupedal.exe in cpp/build-win/, the repo two folders up,
// Python in .venv-win/ in the lab; the packaged app brings its own in python/.
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shlobj.h>
#include <dwmapi.h>
#include <wrl.h>
#include <wil/com.h>
#include <WebView2.h>

#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <sstream>
#include <cwctype>
#include <string>
#include <thread>

using Microsoft::WRL::Callback;
namespace fs = std::filesystem;

namespace {

HWND g_win = nullptr;
wil::com_ptr<ICoreWebView2Controller> g_ctrl;
wil::com_ptr<ICoreWebView2> g_view;
HANDLE g_job = nullptr, g_server = nullptr;
int g_port = 0;
std::wstring g_token;
fs::path g_root;                                     // the folder with webapp.py and web/
std::mutex g_step_mutex;
std::wstring g_step;                                 // the loading window's status line (under g_step_mutex)

int free_port() {
    const SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    sockaddr_in a{};
    a.sin_family = AF_INET;
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    a.sin_port = 0;
    int len = sizeof a;
    bind(s, reinterpret_cast<sockaddr*>(&a), sizeof a);
    getsockname(s, reinterpret_cast<sockaddr*>(&a), &len);
    closesocket(s);
    return ntohs(a.sin_port);
}

// a plain HTTP request to the web server; true if it answered at all
bool http(const char* method, const std::string& path, const std::string& header = "") {
    const SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    sockaddr_in a{};
    a.sin_family = AF_INET;
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    a.sin_port = htons(u_short(g_port));
    bool ok = false;
    if (connect(s, reinterpret_cast<sockaddr*>(&a), sizeof a) == 0) {
        const std::string req = std::string(method) + " " + path + " HTTP/1.0\r\nHost: 127.0.0.1\r\n" + header +
                                "Content-Length: 0\r\n\r\n";
        send(s, req.data(), int(req.size()), 0);
        char buf[64];
        ok = recv(s, buf, sizeof buf, 0) > 0;
    }
    closesocket(s);
    return ok;
}

fs::path exe_dir() {
    wchar_t p[MAX_PATH];
    GetModuleFileNameW(nullptr, p, MAX_PATH);
    return fs::path(p).parent_path();
}

fs::path app_data() {
    PWSTR p = nullptr;
    SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &p);
    fs::path d = fs::path(p) / L"Xupedal";
    CoTaskMemFree(p);
    fs::create_directories(d);
    return d;
}

std::wstring random_token() {
    LARGE_INTEGER t;
    QueryPerformanceCounter(&t);
    wchar_t b[40];
    swprintf(b, 40, L"%08lx%08lx%08lx", GetCurrentProcessId(), t.LowPart, GetTickCount());
    return b;
}

bool start_server(std::wstring& err) {
    // The packaged app (tools/desktop/package.py): Xupedal.exe next to webapp.py and its own
    // Python in python/. The lab: cpp/build-win/Xupedal.exe, Python in .venv-win/.
    const bool packaged = fs::exists(exe_dir() / L"webapp.py");
    const fs::path root = packaged ? exe_dir() : exe_dir().parent_path().parent_path();
    const fs::path python = packaged ? root / L"python" / L"python.exe" : root / L".venv-win" / L"Scripts" / L"python.exe";
    if (!fs::exists(python)) { err = L"No Python at " + python.wstring(); return false; }
    g_root = root;
    g_port = free_port();
    const int engine_port = free_port();
    g_token = random_token();
    // the server and the engine it starts die with this process
    g_job = CreateJobObjectW(nullptr, nullptr);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION li{};
    li.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    SetInformationJobObject(g_job, JobObjectExtendedLimitInformation, &li, sizeof li);

    SetEnvironmentVariableW(L"XUPEDAL_PORT", std::to_wstring(g_port).c_str());
    SetEnvironmentVariableW(L"XUPEDAL_ENGINE_PORT", std::to_wstring(engine_port).c_str());
    SetEnvironmentVariableW(L"XUPEDAL_APP_TOKEN", g_token.c_str());
    SetEnvironmentVariableW(L"PYTHONUTF8", L"1");
    SetEnvironmentVariableW(L"PYTHONUNBUFFERED", L"1");

    const fs::path log = app_data() / L"app.log";             // the server's and the engine's messages
    SECURITY_ATTRIBUTES sa{sizeof sa, nullptr, TRUE};
    HANDLE out = CreateFileW(log.c_str(), GENERIC_WRITE, FILE_SHARE_READ, &sa, CREATE_ALWAYS, 0, nullptr);
    STARTUPINFOW si{};
    si.cb = sizeof si;
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdOutput = si.hStdError = out;
    si.hStdInput = nullptr;
    std::wstring cmd = L"\"" + python.wstring() + L"\" -X utf8 webapp.py";
    PROCESS_INFORMATION pi{};
    const BOOL ok = CreateProcessW(nullptr, cmd.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED,
                                   nullptr, root.c_str(), &si, &pi);
    CloseHandle(out);
    if (!ok) { err = L"Can't start the web server (" + std::to_wstring(GetLastError()) + L")"; return false; }
    AssignProcessToJobObject(g_job, pi.hProcess);
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
    g_server = pi.hProcess;
    return true;
}

// ask the web server to stop (it saves the board and stops the engine); after
// 8 s, or if it doesn't answer, the job object ends both
void stop_server() {
    if (!g_server) return;
    std::string tok;
    for (wchar_t c : g_token) tok += char(c);                // (hex digits only)
    const std::string h = "X-Xupedal-Token: " + tok + "\r\n";
    if (http("POST", "/app/quit", h)) WaitForSingleObject(g_server, 8000);
    CloseHandle(g_server);
    g_server = nullptr;
    if (g_job) { CloseHandle(g_job); g_job = nullptr; }
}

void show_text(const std::wstring& html) {
    if (g_view) g_view->NavigateToString(html.c_str());
}

std::wstring widen(const std::string& s) {
    if (s.empty()) return {};
    const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0);
    std::wstring w(size_t(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), w.data(), n);
    return w;
}

// the loading window's status line, from the newest step the server's log shows
std::wstring startup_step() {
    std::ifstream f(app_data() / L"app.log", std::ios::binary);
    std::stringstream ss;
    ss << f.rdbuf();
    std::string line, step;
    while (std::getline(ss, line)) {
        if (line.rfind("engine: listening", 0) == 0) step = "Starting the audio engine…";
        else if (line.rfind("Board loaded", 0) == 0) step = "Loading the board…";
        else if (line.rfind("audio: opening ", 0) == 0) {
            std::string dev = line.substr(15);
            const size_t b = dev.rfind(" (");
            step = "Opening " + (b == std::string::npos ? dev : dev.substr(0, b)) + "…";
        }
    }
    return widen(step);
}

// a JavaScript string literal
std::wstring js_string(const std::wstring& s) {
    std::wstring o = L"'";
    for (wchar_t c : s) {
        if (c == L'\\' || c == L'\'') { o += L'\\'; o += c; }
        else if (c >= 32) o += c;
    }
    return o + L"'";
}

std::wstring read_version() {
    std::ifstream f(g_root / L"VERSION");
    std::string v;
    std::getline(f, v);
    while (!v.empty() && (v.back() == '\r' || v.back() == ' ')) v.pop_back();
    return widen(v);
}

// the title bar's colours: dark mode on/off and, on Windows 11, the exact background and text
void set_title_colours(bool dark, COLORREF caption, COLORREF text) {
    const BOOL d = dark;
    DwmSetWindowAttribute(g_win, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &d, sizeof d);
    DwmSetWindowAttribute(g_win, 35 /* DWMWA_CAPTION_COLOR */, &caption, sizeof caption);
    DwmSetWindowAttribute(g_win, 36 /* DWMWA_TEXT_COLOR */, &text, sizeof text);
}

// "#rrggbb" -> COLORREF; false if it isn't one
bool parse_colour(const std::wstring& s, COLORREF& c) {
    if (s.size() != 7 || s[0] != L'#') return false;
    for (size_t i = 1; i < 7; ++i) if (!iswxdigit(s[i])) return false;
    const unsigned long v = std::wcstoul(s.c_str() + 1, nullptr, 16);
    c = RGB((v >> 16) & 255, (v >> 8) & 255, v & 255);
    return true;
}

// a message from the page: "titlebar dark|light #bg #text" (settings.js, when the theme or Stage changes)
void page_message(const std::wstring& m) {
    std::wistringstream in(m);
    std::wstring what, mode, bg, fg;
    in >> what >> mode >> bg >> fg;
    COLORREF b, f;
    if (what == L"titlebar" && (mode == L"dark" || mode == L"light") && parse_colour(bg, b) && parse_colour(fg, f))
        set_title_colours(mode == L"dark", b, f);
}

void make_webview() {
    const std::wstring data = (app_data() / L"WebView2").wstring();
    CreateCoreWebView2EnvironmentWithOptions(nullptr, data.c_str(), nullptr,
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [](HRESULT hr, ICoreWebView2Environment* env) -> HRESULT {
                if (FAILED(hr)) {
                    MessageBoxW(g_win, L"The WebView2 runtime is missing (it comes with Windows 11 and Edge).",
                                L"Xupedal", MB_ICONERROR);
                    PostQuitMessage(1);
                    return S_OK;
                }
                env->CreateCoreWebView2Controller(g_win,
                    Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                        [](HRESULT, ICoreWebView2Controller* c) -> HRESULT {
                            if (!c) return S_OK;
                            g_ctrl = c;
                            g_ctrl->get_CoreWebView2(&g_view);
                            wil::com_ptr<ICoreWebView2Settings> s;
                            g_view->get_Settings(&s);
                            s->put_AreDevToolsEnabled(TRUE);
                            s->put_IsStatusBarEnabled(FALSE);
                            RECT r;
                            GetClientRect(g_win, &r);
                            g_ctrl->put_Bounds(r);
                            g_view->add_WebMessageReceived(
                                Callback<ICoreWebView2WebMessageReceivedEventHandler>(
                                    [](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* a) -> HRESULT {
                                        wil::unique_cotaskmem_string m;
                                        if (SUCCEEDED(a->TryGetWebMessageAsString(&m)) && m) page_message(m.get());
                                        return S_OK;
                                    }).Get(), nullptr);
                            // the page keeps its own title ("Xupedal")
                            g_view->add_DocumentTitleChanged(
                                Callback<ICoreWebView2DocumentTitleChangedEventHandler>(
                                    [](ICoreWebView2* v, IUnknown*) -> HRESULT {
                                        wil::unique_cotaskmem_string t;
                                        v->get_DocumentTitle(&t);
                                        SetWindowTextW(g_win, t.get());
                                        return S_OK;
                                    }).Get(), nullptr);
                            // the loading window: web/splash.html, served from the app's own
                            // folder under a made-up host name (the web server isn't up yet)
                            wil::com_ptr<ICoreWebView2_3> v3 = g_view.try_query<ICoreWebView2_3>();
                            if (v3 && fs::exists(g_root / L"web" / L"splash.html")) {
                                v3->SetVirtualHostNameToFolderMapping(L"xupedal.app", (g_root / L"web").c_str(),
                                    COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW);
                                g_view->Navigate((L"https://xupedal.app/splash.html?v=" + read_version()).c_str());
                            } else {
                                show_text(L"<body style='background:#07090D;color:#9CA9BA;font:16px sans-serif;"
                                          L"display:grid;place-items:center;height:95vh'>Starting Xupedal…</body>");
                            }
                            // wait for the web server off the UI thread, then open the page
                            std::thread([] {
                                const auto t0 = std::chrono::steady_clock::now();
                                std::wstring shown;
                                while (!http("GET", "/")) {
                                    const std::wstring s = startup_step();
                                    if (!s.empty() && s != shown) {
                                        shown = s;
                                        { std::lock_guard<std::mutex> g(g_step_mutex); g_step = s; }
                                        PostMessageW(g_win, WM_APP + 3, 0, 0);
                                    }
                                    if (WaitForSingleObject(g_server, 0) == WAIT_OBJECT_0
                                        || std::chrono::steady_clock::now() - t0 > std::chrono::seconds(60)) {
                                        PostMessageW(g_win, WM_APP + 2, 0, 0);
                                        return;
                                    }
                                    std::this_thread::sleep_for(std::chrono::milliseconds(150));
                                }
                                PostMessageW(g_win, WM_APP + 1, 0, 0);
                            }).detach();
                            return S_OK;
                        }).Get());
                return S_OK;
            }).Get());
}

LRESULT CALLBACK wnd_proc(HWND h, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
    case WM_SIZE:
        if (g_ctrl) { RECT r; GetClientRect(h, &r); g_ctrl->put_Bounds(r); }
        return 0;
    case WM_APP + 1:                                      // the web server answers: the page
        if (g_view) g_view->Navigate((L"http://127.0.0.1:" + std::to_wstring(g_port) + L"/").c_str());
        return 0;
    case WM_APP + 3: {                                    // a new status line for the loading window
        std::wstring s;
        { std::lock_guard<std::mutex> g(g_step_mutex); s = g_step; }
        if (g_view) g_view->ExecuteScript((L"window.step && step(" + js_string(s) + L")").c_str(), nullptr);
        return 0;
    }
    case WM_APP + 2: {                                    // it didn't start
        const std::wstring log = (app_data() / L"app.log").wstring();
        show_text(L"<body style='background:#07090D;color:#e8ecf1;font:16px sans-serif;padding:40px'>"
                  L"The web server didn't start. Its messages are in " + log + L"</body>");
        return 0;
    }
    case WM_CLOSE:
        SetWindowTextW(h, L"Xupedal: closing…");
        stop_server();
        DestroyWindow(h);
        return 0;
    case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(h, msg, wp, lp);
}

}  // namespace

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE, PWSTR, int show) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    // One copy at a time: a second engine would share the first one's named
    // shared memory and audio device. Opened again: the running window comes forward.
    HANDLE once = CreateMutexW(nullptr, TRUE, L"Local\\XupedalApp");
    if (GetLastError() == ERROR_ALREADY_EXISTS) {
        for (int i = 0; i < 50; ++i) {               // the first copy may still be starting
            if (HWND w = FindWindowW(L"XupedalWindow", nullptr)) {
                if (IsIconic(w)) ShowWindow(w, SW_RESTORE);
                SetForegroundWindow(w);
                break;
            }
            Sleep(100);
        }
        if (once) CloseHandle(once);
        return 0;
    }
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    WSADATA wsa;
    WSAStartup(MAKEWORD(2, 2), &wsa);
    std::wstring err;
    if (!start_server(err)) {
        MessageBoxW(nullptr, err.c_str(), L"Xupedal", MB_ICONERROR);
        return 1;
    }
    WNDCLASSW wc{};
    wc.lpfnWndProc = wnd_proc;
    wc.hInstance = inst;
    wc.lpszClassName = L"XupedalWindow";
    wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(RGB(7, 9, 13));     // the page's background (--bg)
    wc.hIcon = LoadIcon(inst, MAKEINTRESOURCE(1));   // app.rc: the Pi's Home Screen icon (placeholder)
    RegisterClassW(&wc);
    g_win = CreateWindowExW(0, wc.lpszClassName, L"Xupedal", WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT,
                            1440, 900, nullptr, nullptr, inst, nullptr);
    // the title bar in the page's colours: dark mode (Windows 10 2004+), and on Windows 11
    // the exact background and text colour (older Windows ignores what it doesn't know);
    // dark at first (the loading window), then the page says its theme's colours
    set_title_colours(true, RGB(7, 9, 13), RGB(201, 209, 219));
    ShowWindow(g_win, show == SW_SHOWDEFAULT ? SW_SHOWMAXIMIZED : show);
    make_webview();
    MSG m;
    while (GetMessageW(&m, nullptr, 0, 0)) {
        TranslateMessage(&m);
        DispatchMessageW(&m);
    }
    stop_server();
    WSACleanup();
    return 0;
}
