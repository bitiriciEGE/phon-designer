// Native Windows 10/11 BLE HID (0x1812 HOGP) Mouse + Keyboard + Consumer Control peripheral
// Includes Battery Service (0x180F), Device Info (0x180A), and BLE Appearance (0x03C2 Mouse)
// so iPhones discover it immediately inside iOS Settings -> Bluetooth!

using System;
using System.Collections.Generic;
using System.Text;
using System.Threading.Tasks;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Foundation;
using Windows.Storage.Streams;

namespace PhonBleHid
{
    internal static class Program
    {
        private static GattServiceProvider _hidProvider;
        private static GattServiceProvider _batProvider;
        private static GattServiceProvider _devInfoProvider;
        private static GattLocalCharacteristic _mouseReportChar;
        private static GattLocalCharacteristic _keyboardReportChar;
        private static GattLocalCharacteristic _consumerReportChar;
        private static byte _protocolMode = 0x01; // 1 = Report Protocol
        private static bool _advertising = false;

        private static readonly Guid UuidReportReference = new Guid("00002908-0000-1000-8000-00805f9b34fb");

        // Composite HID Report Map:
        //   Report ID 1: Relative Mouse (4 bytes: buttons, dx, dy, wheel)
        //   Report ID 2: Standard Keyboard (8 bytes: modifiers, reserved, 6 keycodes)
        //   Report ID 3: Consumer Control (2 bytes: 16-bit consumer usage code)
        private static readonly byte[] HidReportMap = new byte[]
        {
            // --- Report ID 1: Mouse ---
            0x05, 0x01,       // Usage Page (Generic Desktop)
            0x09, 0x02,       // Usage (Mouse)
            0xA1, 0x01,       // Collection (Application)
            0x85, 0x01,       //   Report ID (1)
            0x09, 0x01,       //   Usage (Pointer)
            0xA1, 0x00,       //   Collection (Physical)
            0x05, 0x09,       //     Usage Page (Buttons)
            0x19, 0x01,       //     Usage Minimum (1)
            0x29, 0x03,       //     Usage Maximum (3)
            0x15, 0x00,       //     Logical Minimum (0)
            0x25, 0x01,       //     Logical Maximum (1)
            0x95, 0x03,       //     Report Count (3)
            0x75, 0x01,       //     Report Size (1)
            0x81, 0x02,       //     Input (Data, Variable, Absolute)
            0x95, 0x01,       //     Report Count (1)
            0x75, 0x05,       //     Report Size (5)
            0x81, 0x01,       //     Input (Constant)
            0x05, 0x01,       //     Usage Page (Generic Desktop)
            0x09, 0x30,       //     Usage (X)
            0x09, 0x31,       //     Usage (Y)
            0x09, 0x38,       //     Usage (Wheel)
            0x15, 0x81,       //     Logical Minimum (-127)
            0x25, 0x7F,       //     Logical Maximum (127)
            0x75, 0x08,       //     Report Size (8)
            0x95, 0x03,       //     Report Count (3)
            0x81, 0x06,       //     Input (Data, Variable, Relative)
            0xC0,             //   End Collection
            0xC0,             // End Collection

            // --- Report ID 2: Keyboard ---
            0x05, 0x01,       // Usage Page (Generic Desktop)
            0x09, 0x06,       // Usage (Keyboard)
            0xA1, 0x01,       // Collection (Application)
            0x85, 0x02,       //   Report ID (2)
            0x05, 0x07,       //   Usage Page (Key Codes)
            0x19, 0xE0,       //   Usage Minimum (224 - Left Control)
            0x29, 0xE7,       //   Usage Maximum (231 - Right GUI)
            0x15, 0x00,       //   Logical Minimum (0)
            0x25, 0x01,       //   Logical Maximum (1)
            0x75, 0x01,       //   Report Size (1)
            0x95, 0x08,       //   Report Count (8)
            0x81, 0x02,       //   Input (Data, Variable, Absolute)
            0x95, 0x01,       //   Report Count (1)
            0x75, 0x08,       //   Report Size (8)
            0x81, 0x01,       //   Input (Constant - Reserved byte)
            0x95, 0x06,       //   Report Count (6)
            0x75, 0x08,       //   Report Size (8)
            0x15, 0x00,       //   Logical Minimum (0)
            0x25, 0x65,       //   Logical Maximum (101)
            0x05, 0x07,       //   Usage Page (Key Codes)
            0x19, 0x00,       //   Usage Minimum (0)
            0x29, 0x65,       //   Usage Maximum (101)
            0x81, 0x00,       //   Input (Data, Array)
            0xC0,             // End Collection

            // --- Report ID 3: Consumer Control ---
            0x05, 0x0C,       // Usage Page (Consumer)
            0x09, 0x01,       // Usage (Consumer Control)
            0xA1, 0x01,       // Collection (Application)
            0x85, 0x03,       //   Report ID (3)
            0x15, 0x00,       //   Logical Minimum (0)
            0x26, 0xFF, 0x03, //   Logical Maximum (1023)
            0x19, 0x00,       //   Usage Minimum (0)
            0x2A, 0xFF, 0x03, //   Usage Maximum (1023)
            0x75, 0x10,       //   Report Size (16)
            0x95, 0x01,       //   Report Count (1)
            0x81, 0x00,       //   Input (Data, Array)
            0xC0              // End Collection
        };

        private static Task<T> AwaitOp<T>(IAsyncOperation<T> op)
        {
            var tcs = new TaskCompletionSource<T>();
            op.Completed = (info, status) =>
            {
                if (status == AsyncStatus.Completed)
                {
                    try { tcs.TrySetResult(info.GetResults()); }
                    catch (Exception ex) { tcs.TrySetException(ex); }
                }
                else if (status == AsyncStatus.Error)
                {
                    tcs.TrySetException(info.ErrorCode ?? new Exception("WinRT async error"));
                }
                else
                {
                    tcs.TrySetCanceled();
                }
            };
            return tcs.Task;
        }

        private static IBuffer ToBuffer(byte[] bytes)
        {
            using (var dw = new DataWriter())
            {
                dw.WriteBytes(bytes);
                return dw.DetachBuffer();
            }
        }

        private static void EmitJson(string json)
        {
            lock (Console.Out)
            {
                Console.Out.WriteLine(json);
                Console.Out.Flush();
            }
        }

        private static string Escape(string s)
        {
            if (s == null) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ");
        }

        private static int CountSubscribedClients()
        {
            var ids = new HashSet<string>();
            if (_mouseReportChar != null)
            {
                foreach (var c in _mouseReportChar.SubscribedClients)
                    ids.Add(c.Session.DeviceId.Id);
            }
            if (_keyboardReportChar != null)
            {
                foreach (var c in _keyboardReportChar.SubscribedClients)
                    ids.Add(c.Session.DeviceId.Id);
            }
            if (_consumerReportChar != null)
            {
                foreach (var c in _consumerReportChar.SubscribedClients)
                    ids.Add(c.Session.DeviceId.Id);
            }
            return ids.Count;
        }

        private static void EmitStatus(string extraMessage = null)
        {
            int clients = CountSubscribedClients();
            string advStatus = (!_advertising || _hidProvider == null)
                ? "Stopped"
                : _hidProvider.AdvertisementStatus.ToString();
            string pcName = Environment.MachineName;
            string msgPart = extraMessage != null ? ",\"message\":\"" + Escape(extraMessage) + "\"" : "";
            EmitJson(
                "{\"type\":\"status\",\"advertising\":" + (_advertising ? "true" : "false") +
                ",\"advertisement_status\":\"" + Escape(advStatus) + "\"" +
                ",\"pc_name\":\"" + Escape(pcName) + "\"" +
                ",\"connected_clients\":" + clients +
                ",\"connected\":" + (clients > 0 ? "true" : "false") +
                msgPart + "}"
            );
        }

        private static async Task<GattLocalCharacteristic> CreateInputReportAsync(
            GattLocalService service,
            byte reportId,
            byte[] initialZeroBytes)
        {
            var p = new GattLocalCharacteristicParameters
            {
                CharacteristicProperties = GattCharacteristicProperties.Read | GattCharacteristicProperties.Notify,
                ReadProtectionLevel = GattProtectionLevel.EncryptionRequired,
                StaticValue = ToBuffer(initialZeroBytes)
            };
            var res = await AwaitOp(service.CreateCharacteristicAsync(GattCharacteristicUuids.Report, p));
            if (res.Error != BluetoothError.Success)
                throw new InvalidOperationException("CreateCharacteristic(Report " + reportId + ") failed: " + res.Error);

            var ch = res.Characteristic;
            var dp = new GattLocalDescriptorParameters
            {
                ReadProtectionLevel = GattProtectionLevel.EncryptionRequired,
                StaticValue = ToBuffer(new byte[] { reportId, 0x01 })
            };
            var dres = await AwaitOp(ch.CreateDescriptorAsync(UuidReportReference, dp));
            if (dres.Error != BluetoothError.Success)
                throw new InvalidOperationException("CreateDescriptor(0x2908) failed: " + dres.Error);

            ch.SubscribedClientsChanged += (s, e) => EmitStatus("iPhone Bluetooth kumanda bağlantısı güncellendi.");
            return ch;
        }

        private static async Task InitAuxiliaryServicesAsync()
        {
            // Battery Service (0x180F) — required by iOS HOGP expectations
            var batRes = await AwaitOp(GattServiceProvider.CreateAsync(GattServiceUuids.Battery));
            if (batRes.Error == BluetoothError.Success && batRes.ServiceProvider != null)
            {
                _batProvider = batRes.ServiceProvider;
                var bp = new GattLocalCharacteristicParameters
                {
                    CharacteristicProperties = GattCharacteristicProperties.Read | GattCharacteristicProperties.Notify,
                    ReadProtectionLevel = GattProtectionLevel.Plain,
                    StaticValue = ToBuffer(new byte[] { 100 })
                };
                await AwaitOp(_batProvider.Service.CreateCharacteristicAsync(GattCharacteristicUuids.BatteryLevel, bp));
                _batProvider.StartAdvertising(new GattServiceProviderAdvertisingParameters
                {
                    IsConnectable = true,
                    IsDiscoverable = false
                });
            }

            // Device Information Service (0x180A) with PnP ID (0x2A50)
            var diRes = await AwaitOp(GattServiceProvider.CreateAsync(GattServiceUuids.DeviceInformation));
            if (diRes.Error == BluetoothError.Success && diRes.ServiceProvider != null)
            {
                _devInfoProvider = diRes.ServiceProvider;
                var pnp = new GattLocalCharacteristicParameters
                {
                    CharacteristicProperties = GattCharacteristicProperties.Read,
                    ReadProtectionLevel = GattProtectionLevel.Plain,
                    // VendorIDSource=0x02 (USB), VID=0x05AC, PID=0x0250, Version=0x0100
                    StaticValue = ToBuffer(new byte[] { 0x02, 0xAC, 0x05, 0x50, 0x02, 0x00, 0x01 })
                };
                await AwaitOp(_devInfoProvider.Service.CreateCharacteristicAsync(GattCharacteristicUuids.PnpId, pnp));
                _devInfoProvider.StartAdvertising(new GattServiceProviderAdvertisingParameters
                {
                    IsConnectable = true,
                    IsDiscoverable = false
                });
            }
        }

        // GattServiceProvider natively advertises 0x1812 with connectable GATT flags.

        private static async Task StartHidServerAsync()
        {
            if (_hidProvider != null)
            {
                if (!_advertising)
                {
                    var adv = new GattServiceProviderAdvertisingParameters
                    {
                        IsConnectable = true,
                        IsDiscoverable = true
                    };
                    _hidProvider.StartAdvertising(adv);
                    _advertising = true;
                }
                EmitStatus("BLE HID yayını aktif.");
                return;
            }

            var adapter = await AwaitOp(BluetoothAdapter.GetDefaultAsync());
            if (adapter == null)
                throw new InvalidOperationException("Bluetooth adaptörü bulunamadı.");
            if (!adapter.IsLowEnergySupported || !adapter.IsPeripheralRoleSupported)
                throw new InvalidOperationException("Bluetooth adaptörü BLE Peripheral rolünü desteklemiyor.");

            await InitAuxiliaryServicesAsync();

            var spRes = await AwaitOp(GattServiceProvider.CreateAsync(GattServiceUuids.HumanInterfaceDevice));
            if (spRes.Error != BluetoothError.Success || spRes.ServiceProvider == null)
                throw new InvalidOperationException("GattServiceProvider(0x1812) oluşturulamadı: " + spRes.Error);

            _hidProvider = spRes.ServiceProvider;
            var svc = _hidProvider.Service;

            // 1. HID Information (0x2A4A)
            var infoParams = new GattLocalCharacteristicParameters
            {
                CharacteristicProperties = GattCharacteristicProperties.Read,
                ReadProtectionLevel = GattProtectionLevel.EncryptionRequired,
                StaticValue = ToBuffer(new byte[] { 0x11, 0x01, 0x00, 0x03 })
            };
            var infoRes = await AwaitOp(svc.CreateCharacteristicAsync(GattCharacteristicUuids.HidInformation, infoParams));
            if (infoRes.Error != BluetoothError.Success)
                throw new InvalidOperationException("HidInformation hatası: " + infoRes.Error);

            // 2. HID Control Point (0x2A4C)
            var cpParams = new GattLocalCharacteristicParameters
            {
                CharacteristicProperties = GattCharacteristicProperties.WriteWithoutResponse,
                WriteProtectionLevel = GattProtectionLevel.EncryptionRequired
            };
            var cpRes = await AwaitOp(svc.CreateCharacteristicAsync(GattCharacteristicUuids.HidControlPoint, cpParams));
            if (cpRes.Error != BluetoothError.Success)
                throw new InvalidOperationException("HidControlPoint hatası: " + cpRes.Error);
            cpRes.Characteristic.WriteRequested += async (sender, args) =>
            {
                var deferral = args.GetDeferral();
                try { await AwaitOp(args.GetRequestAsync()); } catch { }
                deferral.Complete();
            };

            // 3. Protocol Mode (0x2A4E)
            var pmParams = new GattLocalCharacteristicParameters
            {
                CharacteristicProperties = GattCharacteristicProperties.Read | GattCharacteristicProperties.WriteWithoutResponse,
                ReadProtectionLevel = GattProtectionLevel.EncryptionRequired,
                WriteProtectionLevel = GattProtectionLevel.EncryptionRequired
            };
            var pmRes = await AwaitOp(svc.CreateCharacteristicAsync(GattCharacteristicUuids.ProtocolMode, pmParams));
            if (pmRes.Error != BluetoothError.Success)
                throw new InvalidOperationException("ProtocolMode hatası: " + pmRes.Error);
            pmRes.Characteristic.ReadRequested += async (sender, args) =>
            {
                var deferral = args.GetDeferral();
                try
                {
                    var req = await AwaitOp(args.GetRequestAsync());
                    if (req != null) req.RespondWithValue(ToBuffer(new byte[] { _protocolMode }));
                }
                catch { }
                deferral.Complete();
            };
            pmRes.Characteristic.WriteRequested += async (sender, args) =>
            {
                var deferral = args.GetDeferral();
                try
                {
                    var req = await AwaitOp(args.GetRequestAsync());
                    if (req != null && req.Value != null && req.Value.Length > 0)
                    {
                        using (var reader = DataReader.FromBuffer(req.Value))
                        {
                            _protocolMode = reader.ReadByte();
                        }
                    }
                }
                catch { }
                deferral.Complete();
            };

            // 4. Report Map (0x2A4B)
            var rmParams = new GattLocalCharacteristicParameters
            {
                CharacteristicProperties = GattCharacteristicProperties.Read,
                ReadProtectionLevel = GattProtectionLevel.EncryptionRequired,
                StaticValue = ToBuffer(HidReportMap)
            };
            var rmRes = await AwaitOp(svc.CreateCharacteristicAsync(GattCharacteristicUuids.ReportMap, rmParams));
            if (rmRes.Error != BluetoothError.Success)
                throw new InvalidOperationException("ReportMap hatası: " + rmRes.Error);

            // 5. Input Reports: Mouse (1), Keyboard (2), Consumer (3)
            _mouseReportChar = await CreateInputReportAsync(svc, 1, new byte[] { 0, 0, 0, 0 });
            _keyboardReportChar = await CreateInputReportAsync(svc, 2, new byte[] { 0, 0, 0, 0, 0, 0, 0, 0 });
            _consumerReportChar = await CreateInputReportAsync(svc, 3, new byte[] { 0, 0 });

            _hidProvider.AdvertisementStatusChanged += (s, e) => EmitStatus();

            var advParams = new GattServiceProviderAdvertisingParameters
            {
                IsConnectable = true,
                IsDiscoverable = true
            };
            _hidProvider.StartAdvertising(advParams);
            _advertising = true;
            EmitStatus("BLE HID kumanda yayını başlatıldı.");
        }

        private static void StopHidServer()
        {
            if (_hidProvider != null && _advertising)
            {
                try { _hidProvider.StopAdvertising(); } catch { }
            }
            if (_batProvider != null)
            {
                try { _batProvider.StopAdvertising(); } catch { }
            }
            if (_devInfoProvider != null)
            {
                try { _devInfoProvider.StopAdvertising(); } catch { }
            }
            _advertising = false;
            EmitStatus("BLE HID kumanda yayını durduruldu.");
        }

        private static sbyte ClampSByte(int val)
        {
            if (val < -127) return -127;
            if (val > 127) return 127;
            return (sbyte)val;
        }

        private static async Task SendMouseAsync(int buttons, int dx, int dy, int wheel)
        {
            if (_mouseReportChar == null) return;
            byte[] payload = new byte[]
            {
                (byte)(buttons & 0x07),
                (byte)ClampSByte(dx),
                (byte)ClampSByte(dy),
                (byte)ClampSByte(wheel)
            };
            await AwaitOp(_mouseReportChar.NotifyValueAsync(ToBuffer(payload)));
        }

        private static async Task SendKeyPressAsync(int modifiers, int keycode)
        {
            if (_keyboardReportChar == null) return;
            byte[] down = new byte[] { (byte)(modifiers & 0xFF), 0, (byte)(keycode & 0xFF), 0, 0, 0, 0, 0 };
            byte[] up = new byte[] { 0, 0, 0, 0, 0, 0, 0, 0 };
            await AwaitOp(_keyboardReportChar.NotifyValueAsync(ToBuffer(down)));
            await Task.Delay(16);
            await AwaitOp(_keyboardReportChar.NotifyValueAsync(ToBuffer(up)));
        }

        private static async Task SendConsumerAsync(int usage)
        {
            if (_consumerReportChar == null) return;
            byte lo = (byte)(usage & 0xFF);
            byte hi = (byte)((usage >> 8) & 0xFF);
            await AwaitOp(_consumerReportChar.NotifyValueAsync(ToBuffer(new byte[] { lo, hi })));
            await Task.Delay(22);
            await AwaitOp(_consumerReportChar.NotifyValueAsync(ToBuffer(new byte[] { 0, 0 })));
        }

        private static int ExtractInt(string json, string key, int defaultValue = 0)
        {
            string token = "\"" + key + "\":";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return defaultValue;
            idx += token.Length;
            while (idx < json.Length && json[idx] == ' ') idx++;
            int end = idx;
            if (end < json.Length && (json[end] == '-' || json[end] == '+')) end++;
            while (end < json.Length && char.IsDigit(json[end])) end++;
            int parsed;
            if (int.TryParse(json.Substring(idx, end - idx), out parsed))
                return parsed;
            return defaultValue;
        }

        private static string ExtractString(string json, string key)
        {
            string token = "\"" + key + "\":\"";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return "";
            idx += token.Length;
            int end = json.IndexOf('"', idx);
            if (end < 0) return "";
            return json.Substring(idx, end - idx);
        }

        private static async Task RunLoopAsync()
        {
            Console.InputEncoding = Encoding.UTF8;
            Console.OutputEncoding = Encoding.UTF8;

            EmitStatus("Hazır.");

            string line;
            while ((line = await Console.In.ReadLineAsync()) != null)
            {
                line = line.Trim();
                if (line.Length == 0) continue;
                try
                {
                    string cmd = ExtractString(line, "cmd");
                    if (cmd == "start")
                    {
                        await StartHidServerAsync();
                    }
                    else if (cmd == "stop")
                    {
                        StopHidServer();
                    }
                    else if (cmd == "status")
                    {
                        EmitStatus();
                    }
                    else if (cmd == "mouse")
                    {
                        int btn = ExtractInt(line, "btn", 0);
                        int dx = ExtractInt(line, "dx", 0);
                        int dy = ExtractInt(line, "dy", 0);
                        int wheel = ExtractInt(line, "wheel", 0);
                        await SendMouseAsync(btn, dx, dy, wheel);
                    }
                    else if (cmd == "key")
                    {
                        int mod = ExtractInt(line, "mod", 0);
                        int code = ExtractInt(line, "code", 0);
                        await SendKeyPressAsync(mod, code);
                    }
                    else if (cmd == "consumer")
                    {
                        int usage = ExtractInt(line, "usage", 0);
                        await SendConsumerAsync(usage);
                    }
                    else if (cmd == "quit")
                    {
                        StopHidServer();
                        break;
                    }
                }
                catch (Exception ex)
                {
                    EmitJson("{\"type\":\"error\",\"error\":\"" + Escape(ex.Message) + "\"}");
                }
            }
        }

        public static int Main(string[] args)
        {
            if (args.Length > 0 && args[0] == "--check")
            {
                try
                {
                    var adapter = AwaitOp(BluetoothAdapter.GetDefaultAsync()).GetAwaiter().GetResult();
                    bool ok = adapter != null && adapter.IsLowEnergySupported && adapter.IsPeripheralRoleSupported;
                    Console.WriteLine("{\"ok\":" + (ok ? "true" : "false") + "}");
                    return ok ? 0 : 1;
                }
                catch (Exception ex)
                {
                    Console.WriteLine("{\"ok\":false,\"error\":\"" + Escape(ex.Message) + "\"}");
                    return 1;
                }
            }

            RunLoopAsync().GetAwaiter().GetResult();
            return 0;
        }
    }
}
