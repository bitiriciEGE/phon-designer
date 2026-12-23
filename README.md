# Phon Designer — iPhone Ana Ekran Mirror, Organizer & MCP Stüdyosu

Windows bilgisayarınızda USB veya doğrudan Wi-Fi üzerinden bağlı iPhone'unuzun ana ekranını gerçek ikonlar, klasörler, Dock ve duvar kağıdıyla yansıtan; sürükle-bırak ya da MCP üzerinden bağlanan yapay zekâ ajanlarıyla uygulamaları sınıflandırıp klasörlere ayıran bağımsız masaüstü uygulaması.

## Özellikler

- **Çift Tıkla Windows Setup (`.exe`):** Bağımsız NSIS kurulum paketi (`Phon Designer Setup 0.1.0.exe`). Python kurmanıza gerek kalmadan Masaüstü ve Başlat Menüsü kısayolları oluşturur.
- **USB + Doğrudan Wi-Fi Bağlantısı:** `pymobiledevice3` (`usbmux`) ile hem USB hem aynı ağdaki kablosuz (`Network`) bağlantıyı destekler. Üst çubuktan tek tıkla **Wi-Fi Aç** diyerek kablo olmadan çalışabilirsiniz.
- **İnteraktif Ana Ekran Aynası:** Gerçek duvar kağıdı, gerçek PNG ikonlar, klasör içi önizleme, sürükle-bırak sıralama ve klasörleme.
- **Opsiyonel Canlı Video Mirror (UxPlay / AirPlay):** Windows için derlenmiş `uxplay.exe` ikilisini uygulamanın `tools/uxplay` veri klasörüne koyduğunuzda canlı AirPlay ekran yansıtmayı arayüz içinden başlatıp durdurabilirsiniz.
- **MCP Sunucusu (AI Ajanları İçin):** Antigravity, Claude Desktop, Codex ve Cursor ile `stdio` üzerinden bağlanır. Ajanlar tüm uygulamaları görebilir, analiz edebilir ve doğrudan klasörleme/taşıma yapabilir.
- **Zorunlu Otomatik Yedek & Canlı Senkron:** Her manuel veya MCP yazma işleminden önce tam `icon_state` yedeği yerel olarak kaydedilir ve açık masaüstü penceresi WebSocket üzerinden anlık güncellenir.
- **Sertleştirilmiş Güvenlik Mimarisi:** Yalnızca `127.0.0.1` üzerinde çalışır, her açılışta 256-bit oturum anahtarı (`X-Phon-Token`) üretir, DNS rebinding koruması, Electron `sandbox: true` ve sıkı CSP uygular. Ayrıntılar için [SECURITY.md](SECURITY.md).

## Kurulum ve Kullanım

### 1. Hazır Kurulum (Son Kullanıcı)
`Phon Designer Setup 0.1.0.exe` dosyasını çift tıklayıp kurun. Kurulumdan sonra Masaüstü veya Başlat Menüsü'ndeki **Phon Designer** kısayoluyla doğrudan başlatabilirsiniz.

### 2. AI Ajanı (MCP) Bağlantısı
Uygulamadaki **MCP** sekmesi, çalıştığınız ortama (paketli kurulum veya kaynak kod) göre hazır JSON ve TOML yapılandırmasını otomatik üretir; tek tıkla kopyalayıp MCP istemcinize yapıştırabilirsiniz.

### Sunulan MCP Araçları

| Araç | Açıklama |
| --- | --- |
| `list_devices` | USB, Wi-Fi ve Demo cihazları listeler. |
| `enable_wifi_connection` | USB bağlı cihazda kablosuz Wi-Fi bağlantısını açar/kapatır. |
| `list_installed_apps` | Yüklü tüm uygulamaları kategori ve konumlarıyla getirir. |
| `get_homescreen_layout` | Dock, sayfalar, klasörler ve widget'ları döner. |
| `analyze_homescreen` | Dağınıklık, App Library ve kategori önerisi analizi üretir. |
| `preview_layout_diff` | Değişiklikleri telefona yazmadan önce dry-run diff gösterir. |
| `create_folder` | Yeni klasör oluşturur (veya mevcutla birleştirir), otomatik yedek alır. |
| `move_apps` | Uygulamaları Dock/sayfa/klasör/App Library arasında taşır, otomatik yedek alır. |
| `organize_homescreen` | Tüm ana ekranı klasörlere ayırıp uygular, otomatik yedek alır. |
| `list_backups` | Otomatik ve manuel yedekleri listeler. |
| `restore_backup` | Seçilen yedeği geri yükler (öncesinde güvenlik yedeği alır). |

## Kaynaktan Çalıştırma ve Derleme

### Gereksinimler
- Windows 10/11 (x64)
- Apple Mobile Device Service / iTunes sürücüsü (USB & Wi-Fi `usbmux` için)
- Python 3.12+ ve Node.js 20+ (yalnızca kaynaktan derlerken)

### Geliştirme Modu
```powershell
cd backend
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe -e ".[dev]"

cd ..\desktop
npm install
npm run dev
```

### Testler
```powershell
.\backend\.venv\Scripts\pytest.exe .\backend\tests -v
```

### Windows Setup `.exe` Derleme
1. `desktop\scripts\gen_icon.py` ile uygulama simgesini (`desktop\build\icon.ico`) üretin.
2. `backend\src\phon_designer\launcher.py` dosyasını PyInstaller (`--onedir`) ile `desktop\backend-dist\phon-designer-backend` altına paketleyin.
3. `cd desktop` ve `npm run dist:win` komutunu çalıştırın. Kurulum dosyası `desktop\release\Phon Designer Setup 0.1.0.exe` olarak oluşturulur.

## Lisans

[MIT](LICENSE)
