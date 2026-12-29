#define NOMINMAX
#define NTDDI_VERSION 0x0A00000C
#include <windows.h>
#include <wrl.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <tlhelp32.h>
#include <shlobj.h>
#include <commdlg.h>
#include <algorithm>
#include <vector>
#include <memory>
#include <string>
using namespace Microsoft::WRL;
#define CHECK(expr) do { HRESULT hr_=(expr); if(FAILED(hr_))return hr_; } while(0)
struct Reader {
    ComPtr<IMFSourceReader> src;
    std::vector<short> buf;
    size_t off=0;
    bool end=false;
    ~Reader(){src.Reset();MFShutdown();}
};
constexpr DWORD AUDIO=DWORD(MF_SOURCE_READER_FIRST_AUDIO_STREAM);
extern "C" HRESULT media_open(const wchar_t* path, Reader** result, long long* length) {
    CHECK(MFStartup(MF_VERSION));
    auto r=std::make_unique<Reader>();
    CHECK(MFCreateSourceReaderFromURL(path,nullptr,&r->src));
    CHECK(r->src->SetStreamSelection(DWORD(MF_SOURCE_READER_ALL_STREAMS),FALSE));
    CHECK(r->src->SetStreamSelection(AUDIO,TRUE));
    ComPtr<IMFMediaType> type; CHECK(MFCreateMediaType(&type));
    WAVEFORMATEX fmt={WAVE_FORMAT_PCM,1,16000,32000,2,16,0};
    CHECK(MFInitMediaTypeFromWaveFormatEx(type.Get(),&fmt,sizeof(fmt)));
    CHECK(r->src->SetCurrentMediaType(AUDIO,nullptr,type.Get()));
    PROPVARIANT dur={};
    if(SUCCEEDED(r->src->GetPresentationAttribute(DWORD(MF_SOURCE_READER_MEDIASOURCE),MF_PD_DURATION,&dur)) && dur.vt==VT_UI8)
        *length=dur.uhVal.QuadPart/10000;
    PropVariantClear(&dur);
    *result=r.release(); return S_OK;
}
extern "C" HRESULT media_read(Reader* r, short* dst, int n, int* count){
    int done=0;
    while(done<n){
        if(r->off<r->buf.size()){
            size_t k=std::min<size_t>(n-done,r->buf.size()-r->off);
            memcpy(dst+done,r->buf.data()+r->off,k*2); r->off+=k; done+=(int)k; continue;
        }
        if(r->end)break;
        DWORD flags=0; ComPtr<IMFSample> sample;
        CHECK(r->src->ReadSample(AUDIO,0,nullptr,&flags,nullptr,&sample));
        r->end=(flags&MF_SOURCE_READERF_ENDOFSTREAM)!=0;
        if(flags&MF_SOURCE_READERF_ERROR)return E_FAIL;
        if(!sample)continue;
        ComPtr<IMFMediaBuffer> b; CHECK(sample->ConvertToContiguousBuffer(&b));
        BYTE* data=nullptr; DWORD len=0; CHECK(b->Lock(&data,nullptr,&len));
        r->buf.resize(len/2); memcpy(r->buf.data(),data,len&~1u); r->off=0;
        b->Unlock();
    }
    *count=done; return S_OK;
}
extern "C" void media_close(Reader* r){delete r;}

class LoopbackCallback final : public RuntimeClass<RuntimeClassFlags<ClassicCom>, IActivateAudioInterfaceCompletionHandler, FtmBase>{
public:
    HANDLE ready=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    ~LoopbackCallback(){if(ready)CloseHandle(ready);}
    HRESULT STDMETHODCALLTYPE ActivateCompleted(IActivateAudioInterfaceAsyncOperation*) override {
        SetEvent(ready);return S_OK;
    }
};
struct Input {
    ComPtr<IAudioClient> client;
    ComPtr<IAudioCaptureClient> capture;
    HANDLE process=nullptr;
    ~Input(){if(client)client->Stop(); if(process)CloseHandle(process);}
};
extern "C" HRESULT input_open(unsigned pid,Input** result){
    auto r=std::make_unique<Input>();
    DWORD flags=AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM|AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    if(pid){
        r->process=OpenProcess(SYNCHRONIZE,FALSE,pid);
        if(!r->process)return HRESULT_FROM_WIN32(GetLastError());
        AUDIOCLIENT_ACTIVATION_PARAMS ap={};
        ap.ActivationType=AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
        ap.ProcessLoopbackParams={pid,PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE};
        PROPVARIANT pv={};pv.vt=VT_BLOB;pv.blob={sizeof(ap),reinterpret_cast<BYTE*>(&ap)};
        auto cb=Make<LoopbackCallback>(); if(!cb || !cb->ready)return E_OUTOFMEMORY;
        ComPtr<IActivateAudioInterfaceAsyncOperation> op;
        CHECK(ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,__uuidof(IAudioClient),&pv,cb.Get(),&op));
        if(WaitForSingleObject(cb->ready,8000)!=WAIT_OBJECT_0)return HRESULT_FROM_WIN32(ERROR_TIMEOUT);
        HRESULT status=E_FAIL;ComPtr<IUnknown> obj;
        CHECK(op->GetActivateResult(&status,&obj)); CHECK(status); CHECK(obj.As(&r->client));
        flags|=AUDCLNT_STREAMFLAGS_LOOPBACK;
    }else{
        ComPtr<IMMDeviceEnumerator> en; ComPtr<IMMDevice> dev;
        CHECK(CoCreateInstance(__uuidof(MMDeviceEnumerator),nullptr,CLSCTX_ALL,IID_PPV_ARGS(&en)));
        CHECK(en->GetDefaultAudioEndpoint(eCapture,eCommunications,&dev));
        CHECK(dev->Activate(__uuidof(IAudioClient),CLSCTX_ALL,nullptr,(void**)r->client.GetAddressOf()));
    }
    WAVEFORMATEX fmt={WAVE_FORMAT_PCM,1,16000,32000,2,16,0};
    CHECK(r->client->Initialize(AUDCLNT_SHAREMODE_SHARED,flags,5000000,0,&fmt,nullptr));
    CHECK(r->client->GetService(IID_PPV_ARGS(&r->capture)));
    CHECK(r->client->Start()); *result=r.release(); return S_OK;
}
extern "C" HRESULT input_read(Input* r, short* dst, int n, int* count){
    if(r->process && WaitForSingleObject(r->process,0)==WAIT_OBJECT_0)return HRESULT_FROM_WIN32(ERROR_PROCESS_ABORTED);
    UINT32 next=0; int done=0;
    for(;;){
        CHECK(r->capture->GetNextPacketSize(&next));
        if(!next || done+next>(UINT32)n) break;
        DWORD flags=0; BYTE* data=nullptr;
        CHECK(r->capture->GetBuffer(&data,&next,&flags,nullptr,nullptr));
        if(done+next>(UINT32)n){r->capture->ReleaseBuffer(0);return E_UNEXPECTED;}
        if(flags&AUDCLNT_BUFFERFLAGS_SILENT) memset(dst+done,0,next*2); else memcpy(dst+done,data,next*2);
        done+=next; CHECK(r->capture->ReleaseBuffer(next));
    }
    *count=done;return S_OK;
}
extern "C" void input_close(Input* r){delete r;}
// Return only a root process for the named call application, never the entire render endpoint.
extern "C" unsigned call_pid(unsigned kind){
    HANDLE s=CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0);if(s==INVALID_HANDLE_VALUE)return 0;
    std::vector<PROCESSENTRY32W> hits; PROCESSENTRY32W p={};p.dwSize=sizeof(p);
    if(Process32FirstW(s,&p))do{
        if(kind==1 ? (!_wcsicmp(p.szExeFile,L"Discord.exe")||!_wcsicmp(p.szExeFile,L"DiscordPTB.exe")||!_wcsicmp(p.szExeFile,L"DiscordCanary.exe")) : !_wcsicmp(p.szExeFile,L"Telegram.exe"))hits.push_back(p);
    }while(Process32NextW(s,&p));
    CloseHandle(s);
    for(auto& h:hits)if(std::none_of(hits.begin(),hits.end(),[&](auto& q){return q.th32ProcessID==h.th32ParentProcessID;}))return h.th32ProcessID;
    return 0;
}
extern "C" bool pick_file(wchar_t* out,DWORD len){
    OPENFILENAMEW x={}; x.lStructSize=sizeof(x);x.hwndOwner=GetActiveWindow();
    x.lpstrFile=out; x.nMaxFile=len;
    x.lpstrFilter=L"Audio / Video\0*.m4a;*.wav;*.mp3;*.mp4;*.aac;*.flac;*.wma;*.wmv;*.mkv;*.webm;*.ogg;*.opus\0All\0*.*\0";
    x.Flags=OFN_EXPLORER|OFN_NOCHANGEDIR|OFN_FILEMUSTEXIST|OFN_PATHMUSTEXIST;
    return GetOpenFileNameW(&x)!=0;
}
extern "C" bool pick_folder(wchar_t* out,DWORD len){
    ComPtr<IFileOpenDialog> d;
    if(FAILED(CoCreateInstance(CLSID_FileOpenDialog,nullptr,CLSCTX_ALL,IID_PPV_ARGS(&d))))return false;
    d->SetOptions(FOS_PICKFOLDERS|FOS_FORCEFILESYSTEM|FOS_PATHMUSTEXIST|FOS_NOCHANGEDIR);
    ComPtr<IShellItem> v;PWSTR p=nullptr;
    if(FAILED(d->Show(GetActiveWindow()))||FAILED(d->GetResult(&v))||FAILED(v->GetDisplayName(SIGDN_FILESYSPATH,&p)))return false;
    bool ok=wcscpy_s(out,len,p)==0;CoTaskMemFree(p);return ok;
}
extern "C" void open_doc(const wchar_t* path){ShellExecuteW(nullptr,L"open",path,nullptr,nullptr,SW_SHOW);}
extern "C" void stamp(wchar_t* out,int n){
    SYSTEMTIME t;GetLocalTime(&t);
    swprintf_s(out,n,L"%04d-%02d-%02d %02d-%02d-%02d",t.wYear,t.wMonth,t.wDay,t.wHour,t.wMinute,t.wSecond);
}
extern "C" void alert(const wchar_t* msg){MessageBoxW(nullptr,msg,L"Replika",MB_ICONWARNING|MB_OK);}
extern "C" void init_ui(){OleInitialize(nullptr);}

