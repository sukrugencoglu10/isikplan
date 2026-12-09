# Işıkplan

Tarayıcıda çalışan kat planı editörü, 3B model ve gün ışığı simülatörü. Odaları eklersiniz; kapılar, pencereler ve geçişler otomatik yerleşir, plan tek tıkla gezilebilir bir 3B modele döner ve her odanın ne kadar gün ışığı aldığı hesaplanır.

Harici kütüphane, CAD/BIM programı, internet bağlantısı ya da hesap gerekmez.

## Çalıştırma

**Kurulumsuz:** `dist/isikplan.html` dosyasına çift tıklayın.

**Geliştirme sunucusuyla** (Node.js 18 veya üstü; `npm install` gerekmez):

```
npm start
```

Ardından http://localhost:5173 adresini açın. Port doluysa: `node server.mjs 5180`

| Komut | İşlev |
|---|---|
| `npm start` | Yerel sunucu |
| `npm test` | Birim testleri |
| `npm run build` | Kaynaktan `dist/isikplan.html` üretir (kaynak değişince yeniden çalıştırın) |

WebGL2 destekleyen güncel bir tarayıcı gerekir (Chrome, Edge, Firefox, Safari 15+). Kaynak klasördeki `index.html` çift tıklamayla açılmaz; tarayıcılar ES modüllerini `file://` üzerinden yüklemez.

## Kullanım

**Plan.** Soldaki oda tipine tıklayın, çizime sürükleyin ya da ölçü girerek ekleyin. Odaları sürükleyin, tutamaçlardan boyutlandırın veya sağ panelde koordinat yazın. Kapı ve pencereler siz odaları değiştirdikçe güncellenir. Elle taşıdığınız veya sildiğiniz bir açıklığa motor bir daha dokunmaz; "Bu odayı otomatiğe döndür" bunu geri alır. Çakışan odalar, ulaşılamayan odalar, duvara sığmayan açıklıklar ve birbirine çarpan kapı kanatları çizimde ve "Plan denetimi" bölümünde işaretlenir.

Her bulgunun altında **Otomatik düzelt**, birden çok bulgu varsa üstte **Tümünü otomatik düzelt** tuşu bulunur. Düzeltici olası çözümleri planın bir kopyasında dener ve yalnızca bulguyu gideren, toplam sorunu da azaltan en küçük değişikliği uygular. Bu değişiklik odayı kaydırmak veya boyutlandırmak, açıklığı taşımak, çevirmek, eklemek ya da silmek olabilir. Her düzeltme tek Ctrl+Z ile geri alınır. Güvenli bir çözüm yoksa plan değişmez ve ne yapabileceğiniz yazılır.

**3B model.** Serbest kamerayla döndürün, kaydırın, yakınlaşın; kesit yüksekliğini ve tavanı ayarlayın. "İç gezinme" ile kapılardan geçerek yürüyün veya listeden bir oda seçin.

**Gün ışığı.** Saat, ay/mevsim, konum, bina yönelimi ve gökyüzü durumunu değiştirin. Isı haritası anlık lux, güneş saati veya gün ışığı faktörünü gösterir. Sağdaki rapor her odanın düzeyini verir.

Plan bu tarayıcıda otomatik saklanır. Dosya menüsünden JSON kaydedip açabilir, planı ve 3B görüntüyü PNG olarak indirebilirsiniz.

### Kısayollar

| Tuş | İşlev |
|---|---|
| V / R / K / B / L / P | Seç / Oda çiz / Kapı / Geçiş / Balkon kapısı / Pencere |
| F / G | Seçili kapının menteşesi / açılma yönü |
| T | Seçili odayı 90° çevir |
| Ok tuşları (Shift ile) | 5 cm (50 cm) kaydır |
| Delete, Ctrl+D | Sil, çoğalt |
| Ctrl+Z / Ctrl+Y / Ctrl+S | Geri al / yinele / JSON kaydet |
| Alt (sürüklerken) | Yapışmayı kapat |
| Shift (boyutlandırırken) | Komşu duvarı taşıma |
| Boşluk, sağ veya orta tuşla sürükle | Çizimi kaydır |
| Gezintide: WASD / oklar, Q-E, Shift, Esc | Yürü, dön, koş, çık |

## Yapı

```
index.html, styles/app.css   Sayfa ve stiller
server.mjs, build.mjs        Yerel sunucu, tek dosya derleyici (yalnızca Node çekirdeği)
src/main.js                  Modülleri bağlar, modlar ve kısayollar
src/core/                    Veri modeli, duvar türetme, otomatik kapı/pencere, denetim, otomatik düzeltme, geri alma
src/editor2d/                2D çizim ve etkileşim (Canvas 2D)
src/scene3d/                 Geometri üretimi, WebGL2 çizici, gölgelendiriciler, kameralar
src/sun/                     Güneş konumu, ışın izleme, ısı haritası
src/ui/                      Paneller, zaman çubuğu, pusula, rapor
tests/                       Birim testleri (node:test)
```

## Otomatik yerleşim kuralları

- Giriş kapısı dış duvara; öncelik antre, koridor, salon, mutfak sırasıyla.
- Girişten başlayan bir erişim ağacı kurulur ve her odaya en uygun komşusundan kapı açılır. Örneğin ebeveyn banyosu yatak odasından, banyo ve WC koridor ya da antreden, balkon salon veya mutfaktan açılır. Islak hacimler dar kapı alır, uygun ortak alanlar kapısız geçişle bağlanır.
- Pencereler yalnızca dış duvarlara konur. Boyutları oda alanına göre hedeflenen cam oranından, cepheleri yönelime göre seçilir.

## Gün ışığı hesabı

- Güneş konumu NOAA formülleriyle hesaplanır.
- Doğrudan güneş, duvar, tavan ve açıklıklara karşı ışın izlemeyle bulunur.
- Yayılı ışık için CIE kapalı gök dağılımıyla gün ışığı faktörü ve yaklaşık iç yansıma kullanılır.
- Oda düzeyi, 08.00–18.00 arasındaki tipik aydınlığın ortalamasıdır: 120 lux altı **Düşük**, 120–300 **Orta**, 300 üstü **Yüksek**.

## Sınırlar

- Odalar eksenlere paralel dikdörtgendir; L biçimli bir mekân, geçişle bağlanan iki odayla kurulur. Tek kat desteklenir.
- Lux değerleri ön tasarım karşılaştırması içindir; resmî aydınlatma veya enerji hesabı yerine geçmez.
- Çevre binalar, ağaçlar, perde ve mobilya hesaba katılmaz.
- Otomatik yerleşim genel mimari kurallara dayanır; yönetmelik uygunluğunu denetlemez.
