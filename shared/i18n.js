/**
 * Lumina Studio — Unified 10-Language i18n Pack (Zero-Reload, Shared across Hub/Photo/Vocal/Video)
 * Languages: EN, DE, FR, ES, VI, JA, KO, ZH, PT, IT
 */

const LANG_KEY = 'lumina_studio_lang';

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'EN • English' },
  { code: 'de', label: 'DE • Deutsch' },
  { code: 'fr', label: 'FR • Français' },
  { code: 'es', label: 'ES • Español' },
  { code: 'vi', label: 'VI • Tiếng Việt' },
  { code: 'ja', label: 'JA • 日本語' },
  { code: 'ko', label: 'KO • 한국어' },
  { code: 'zh', label: 'ZH • 中文' },
  { code: 'pt', label: 'PT • Português' },
  { code: 'it', label: 'IT • Italiano' },
];

export const TRANSLATIONS = {
  en: {},
  de: {
    'Hub': 'Start', 'Photo 3D': 'Foto 3D', 'Vocal AI': 'Vocal KI', 'Video': 'Video',
    'Install App': 'App installieren', 'Stats': 'Statistik', 'Share B/A': 'Vorher/Nachher',
    'Upload Photo': 'Foto hochladen', 'Upload Video': 'Video hochladen',
    '$1.99 Lifetime VIP': '1,99 $ Lifetime-VIP', 'VIP ACTIVE • LIFETIME': 'VIP AKTIV • LEBENSLANG',
    'Open Photo 3D Darkroom': 'Foto 3D-Dunkelkammer öffnen', 'Open Vocal Studio': 'Vocal-Studio öffnen',
    'Open Video Cinema Studio': 'Video-Kino-Studio öffnen',
    'Unlock All-Access Lifetime VIP — $1.99': 'Lifetime-VIP für alle 3 Studios — 1,99 $',
    'One Lifetime Key Unlocks All 3 Studios Forever': 'Ein Lifetime-Key schaltet alle 3 Studios dauerhaft frei',
    '3-in-1 Studio • Zero Subscriptions • Zero Watermarks': '3-in-1 Studio • Keine Abos • Keine Wasserzeichen',
    'Pro Photo, Vocal & Video in Your Browser.': 'Profi-Foto, Vocal & Video direkt im Browser.',
    'Split Before/After': 'Vorher/Nachher', 'Interactive 3D Light Orb': '3D-Lichtkugel',
    'Inspect Depth Map': 'Tiefenkarte', 'Inspect Normal Map': 'Normalenkarte',
    'OCR Scan': 'OCR-Scan', 'Pixel Loupe': 'Pixellupe', 'Safe Grid': 'Hilfsraster',
    'Clean & Look': 'Basis & Look', '★ 3D Light': '★ 3D-Licht', 'f/1.4 & Film': 'f/1.4 & Film',
    'Face & MP': 'Gesicht & MP', 'Free Clean HD': 'Gratis Clean HD', 'Reset': 'Zurücksetzen',
    'Shadow Rescue': 'Schattenrettung', 'Night Denoise': 'Nacht-Entrauschen', 'Clarity': 'Klarheit',
    'Color Warmth': 'Wärme', 'Contrast': 'Kontrast', 'OCR Ultra-Crisp Deblur': 'OCR-Ultra-Schärfe',
    '12 Viral Internet Presets': '12 Virale Presets', 'AI Face Fix': 'KI-Gesichtskorrektur',
    'Keep 100% original facial identity when AI-edited photos (Gemini/Midjourney) drift faces on zoom.': 'Originalgesicht 100 % erhalten, wenn KI-Fotos (Gemini/Midjourney) beim Zoomen abweichen.',
    '+ Upload Original Face (Ref)': '+ Originalgesicht laden (Ref)', 'No reference face selected yet': 'Noch kein Referenzgesicht gewählt',
    'Restore Original Face (Anti-Drift)': 'Originalgesicht wiederherstellen',
    'Click OCR Scan to measure sharpness & detail zones.': 'Klicke OCR-Scan für Schärfe & Detailzonen.',
    'Face Lock Strength': 'Gesichtsschutz', 'Skin Color Match': 'Hautton-Abgleich',
    'Edge Feather': 'Kantenweichheit', 'Face Scale': 'Gesichtsgröße',
    'Lighting Rigs': 'Licht-Setups', '3D Light Intensity': '3D-Lichtstärke', 'Light Height (Z)': 'Lichthöhe (Z)',
    'Background Mood Dim': 'Hintergrund abdunkeln', 'Optical DSLR Lens Bokeh': 'Optisches DSLR-Bokeh',
    'Aperture': 'Blende', 'Focus Depth': 'Fokustiefe', 'Cinema Film Stock': 'Kino-Filmlooks',
    'IG / FB / TikTok Templates': 'IG / FB / TikTok-Vorlagen', 'Social Border Frame': 'Social-Rahmen',
    'Target Megapixels': 'Ziel-Megapixel', 'Export Format': 'Exportformat',
    'Split': 'Teilen', 'Graded': 'Bearbeitet', 'Original': 'Original',
    'Play': 'Abspielen', 'Loop': 'Schleife', 'Audio On': 'Ton an',
    'Presets': 'Presets', 'Clean ($0)': 'Basis (0 $)', '★ Cinema': '★ Kino', 'Social & MP': 'Social & MP',
    '12 Viral Internet Looks': '12 Virale Internet-Looks', 'Exposure': 'Belichtung', 'Saturation': 'Sättigung',
    'Warmth / Temp': 'Wärme / Temp', 'Clarity & Sharpen': 'Klarheit & Schärfe',
    '35mm Halation Glow': '35mm Halation-Glanz', 'Key Spotlight Orb': 'Spotlight-Kugel',
    'Film Grain Texture': 'Filmkorn', 'Voice Denoise & Level': 'Sprach-Entrauschen',
    'Voice Clarity Boost': 'Stimmklarheit', 'Studio Space Reverb': 'Studio-Raumhall',
    'Target Megapixels / Res': 'Ziel-Megapixel / Auflösung', 'Format': 'Format',
    'Grab Current Frame Snapshot (.png)': 'Aktuellen Frame speichern (.png)',
    'Export Clean HD (1080p) — Free ($0)': 'Clean HD exportieren (1080p) — Gratis',
    'Export 4K Cinema Master (60fps) — $1.99 Lifetime': '4K Kino-Master (60fps) — 1,99 $ Lifetime',
    'Click OCR Scan to measure frame sharpness & detail zones.': 'Klicke OCR-Scan für Frame-Schärfe & Detailzonen.',
    'Demo Takes (1-Click)': 'Demo-Takes (1-Klick)', 'Import Audio / Video': 'Audio / Video importieren',
    'Live Mic': 'Live-Mikro', 'Drop vocal take or click to browse': 'Gesangsaufnahme hier ablegen oder wählen',
    '✦ HD Sharpen': '✦ HD-Schärfe', '✿ Beauty & Blush': '✿ Beauty & Rouge', '✎ Magic Eraser': '✎ Radierer',
    '❖ Outfit Studio': '❖ Outfit-Studio', '★ Auto Cinema': '★ Auto-Kino', '↶ Undo': '↶ Zurück',
    'Apply Beauty': 'Beauty anwenden', 'Erase Object': 'Objekt löschen', 'Apply Outfit': 'Outfit anwenden',
    'Clear Mask': 'Maske leeren', 'Beauty & Rosy Glow': 'Beauty & Rosiger Glow', 'HD Detail Sharpen': 'HD-Detailschärfe',
    'Home': 'Start', 'Discover': 'Entdecken', 'Collage': 'Collage', 'Me': 'Profil',
    'Photo': 'Foto', 'Edit Video': 'Video bearbeiten', 'Beautify': 'Beauty',
    'Video Retouch': 'Video-Retusche', 'HD Enhancer': 'HD-Schärfe', '3D Relight': '3D-Licht',
    'f/1.4 Bokeh': 'f/1.4 Bokeh', 'Social Format': 'Social-Format', 'Trending': 'Trend',
    'Favorites': 'Favoriten', 'Templates': 'Vorlagen', 'PicStrip': 'Streifen',
    'Save Collage': 'Speichern', 'Try': 'Testen',
    'Refresh Telemetry': 'Daten aktualisieren', 'Close': 'Schließen',
  },
  fr: {
    'Hub': 'Accueil', 'Photo 3D': 'Photo 3D', 'Vocal AI': 'Voix IA', 'Video': 'Vidéo',
    'Install App': 'Installer', 'Stats': 'Stats', 'Share B/A': 'Avant/Après',
    'Upload Photo': 'Importer Photo', 'Upload Video': 'Importer Vidéo',
    '$1.99 Lifetime VIP': 'VIP à vie 1,99 $', 'VIP ACTIVE • LIFETIME': 'VIP ACTIF • À VIE',
    'Open Photo 3D Darkroom': 'Ouvrir Photo 3D', 'Open Vocal Studio': 'Ouvrir Vocal Studio',
    'Open Video Cinema Studio': 'Ouvrir Vidéo Cinéma',
    'Unlock All-Access Lifetime VIP — $1.99': 'Débloquer VIP à vie (3 studios) — 1,99 $',
    'One Lifetime Key Unlocks All 3 Studios Forever': 'Une seule clé à vie débloque les 3 studios pour toujours',
    '3-in-1 Studio • Zero Subscriptions • Zero Watermarks': 'Studio 3-en-1 • Sans abonnement • Sans filigrane',
    'Pro Photo, Vocal & Video in Your Browser.': 'Photo 3D, Voix & Vidéo Pro dans votre navigateur.',
    'Split Before/After': 'Avant/Après', 'Interactive 3D Light Orb': 'Orbe lumière 3D',
    'Inspect Depth Map': 'Carte profondeur', 'Inspect Normal Map': 'Carte normales',
    'OCR Scan': 'Scan OCR', 'Pixel Loupe': 'Loupe Pixel', 'Safe Grid': 'Zone sûre',
    'Clean & Look': 'Clean & Look', '★ 3D Light': '★ Lumière 3D', 'f/1.4 & Film': 'f/1.4 & Film',
    'Face & MP': 'Visage & MP', 'Free Clean HD': 'Clean HD Gratuit', 'Reset': 'Réinitialiser',
    'Shadow Rescue': 'Récupération ombres', 'Night Denoise': 'Débruitage nuit', 'Clarity': 'Clarté',
    'Color Warmth': 'Chaleur', 'Contrast': 'Contraste', 'OCR Ultra-Crisp Deblur': 'Netteté OCR',
    '12 Viral Internet Presets': '12 Préréglages Viraux', 'AI Face Fix': 'Correction Visage IA',
    'Keep 100% original facial identity when AI-edited photos (Gemini/Midjourney) drift faces on zoom.': 'Gardez 100 % du visage d’origine quand une image IA (Gemini/Midjourney) déforme les traits.',
    '+ Upload Original Face (Ref)': '+ Importer visage d’origine', 'No reference face selected yet': 'Aucun visage de référence sélectionné',
    'Restore Original Face (Anti-Drift)': 'Restaurer le visage d’origine',
    'Click OCR Scan to measure sharpness & detail zones.': 'Cliquez Scan OCR pour mesurer la netteté.',
    'Face Lock Strength': 'Force verrou visage', 'Skin Color Match': 'Teinte peau',
    'Edge Feather': 'Contour doux', 'Face Scale': 'Échelle visage',
    'Lighting Rigs': 'Éclairages 3D', '3D Light Intensity': 'Intensité 3D', 'Light Height (Z)': 'Hauteur (Z)',
    'Background Mood Dim': 'Assombrir fond', 'Optical DSLR Lens Bokeh': 'Bokeh reflex DSLR',
    'Aperture': 'Ouverture', 'Focus Depth': 'Profondeur focus', 'Cinema Film Stock': 'Pellicules cinéma',
    'IG / FB / TikTok Templates': 'Modèles IG / FB / TikTok', 'Social Border Frame': 'Cadre social',
    'Target Megapixels': 'Mégapixels cible', 'Export Format': 'Format export',
    'Split': 'Diviser', 'Graded': 'Étalonné', 'Original': 'Original',
    'Play': 'Lire', 'Loop': 'Boucle', 'Audio On': 'Son actif',
    'Presets': 'Styles', 'Clean ($0)': 'Clean (0 $)', '★ Cinema': '★ Cinéma', 'Social & MP': 'Social & MP',
    '12 Viral Internet Looks': '12 Looks Viraux', 'Exposure': 'Exposition', 'Saturation': 'Saturation',
    'Warmth / Temp': 'Chaleur / Temp', 'Clarity & Sharpen': 'Clarté & Netteté',
    '35mm Halation Glow': 'Halo 35mm', 'Key Spotlight Orb': 'Spot lumineux',
    'Film Grain Texture': 'Grain film', 'Voice Denoise & Level': 'Nettoyage voix',
    'Voice Clarity Boost': 'Clarté vocale', 'Studio Space Reverb': 'Réverbe studio',
    'Target Megapixels / Res': 'Mégapixels / Résolution', 'Format': 'Format',
    'Grab Current Frame Snapshot (.png)': 'Capturer l’image (.png)',
    'Export Clean HD (1080p) — Free ($0)': 'Exporter HD Clean (1080p) — Gratuit',
    'Export 4K Cinema Master (60fps) — $1.99 Lifetime': 'Master Cinéma 4K (60fps) — 1,99 $ à vie',
    'Click OCR Scan to measure frame sharpness & detail zones.': 'Cliquez Scan OCR pour analyser la netteté.',
    'Demo Takes (1-Click)': 'Prises démo (1 clic)', 'Import Audio / Video': 'Importer Audio / Vidéo',
    'Live Mic': 'Micro live', 'Drop vocal take or click to browse': 'Déposez une prise vocale ou parcourez',
    '✦ HD Sharpen': '✦ Netteté HD', '✿ Beauty & Blush': '✿ Beauté & Blush', '✎ Magic Eraser': '✎ Gomme Magique',
    '❖ Outfit Studio': '❖ Studio Tenue', '★ Auto Cinema': '★ Ciné Auto', '↶ Undo': '↶ Annuler',
    'Apply Beauty': 'Appliquer Beauté', 'Erase Object': 'Effacer l’objet', 'Apply Outfit': 'Appliquer Tenue',
    'Clear Mask': 'Effacer masque', 'Beauty & Rosy Glow': 'Beauté & Éclat rosé', 'HD Detail Sharpen': 'Netteté HD',
    'Home': 'Accueil', 'Discover': 'Découvrir', 'Collage': 'Collage', 'Me': 'Profil',
    'Photo': 'Photo', 'Edit Video': 'Éditer Vidéo', 'Beautify': 'Beauté',
    'Video Retouch': 'Retouche Vidéo', 'HD Enhancer': 'Netteté HD', '3D Relight': 'Éclairage 3D',
    'f/1.4 Bokeh': 'Bokeh f/1.4', 'Social Format': 'Format Social', 'Trending': 'Tendances',
    'Favorites': 'Favoris', 'Templates': 'Modèles', 'PicStrip': 'Bande',
    'Save Collage': 'Enregistrer', 'Try': 'Essayer',
    'Refresh Telemetry': 'Actualiser', 'Close': 'Fermer',
  },
  es: {
    'Hub': 'Inicio', 'Photo 3D': 'Foto 3D', 'Vocal AI': 'Voz IA', 'Video': 'Video',
    'Install App': 'Instalar', 'Stats': 'Estadísticas', 'Share B/A': 'Antes/Después',
    'Upload Photo': 'Subir Foto', 'Upload Video': 'Subir Video',
    '$1.99 Lifetime VIP': 'VIP de por vida $1.99', 'VIP ACTIVE • LIFETIME': 'VIP ACTIVO • DE POR VIDA',
    'Open Photo 3D Darkroom': 'Abrir Foto 3D', 'Open Vocal Studio': 'Abrir Estudio Vocal',
    'Open Video Cinema Studio': 'Abrir Video Cine',
    'Unlock All-Access Lifetime VIP — $1.99': 'Desbloquear VIP de por vida — $1.99',
    'One Lifetime Key Unlocks All 3 Studios Forever': 'Una sola clave desbloquea los 3 estudios para siempre',
    'OCR Scan': 'Escáner OCR', 'Pixel Loupe': 'Lupa Píxel', 'Safe Grid': 'Guía Segura',
    'Shadow Rescue': 'Rescate sombras', 'Night Denoise': 'Quitar ruido', 'Clarity': 'Claridad',
    'Color Warmth': 'Calidez', 'Contrast': 'Contraste', 'OCR Ultra-Crisp Deblur': 'Nitidez OCR',
    '12 Viral Internet Presets': '12 Filtros Virales', 'AI Face Fix': 'Reparar Rostro IA',
    '+ Upload Original Face (Ref)': '+ Subir rostro original', 'No reference face selected yet': 'Sin rostro de referencia',
    'Restore Original Face (Anti-Drift)': 'Restaurar rostro original',
    'IG / FB / TikTok Templates': 'Plantillas IG / FB / TikTok', 'Social Border Frame': 'Marco Social',
    'Target Megapixels': 'Megapíxeles', 'Export Format': 'Formato',
    'Split': 'Dividir', 'Graded': 'Editado', 'Original': 'Original',
    'Play': 'Reproducir', 'Loop': 'Bucle', 'Audio On': 'Audio Sí',
    'Presets': 'Estilos', 'Clean ($0)': 'Gratis ($0)', '★ Cinema': '★ Cine', 'Social & MP': 'Social y MP',
    'Exposure': 'Exposición', 'Saturation': 'Saturación',
    'Grab Current Frame Snapshot (.png)': 'Capturar fotograma (.png)',
    'Export Clean HD (1080p) — Free ($0)': 'Exportar HD Gratis ($0)',
    'Export 4K Cinema Master (60fps) — $1.99 Lifetime': 'Exportar 4K Cine (60fps) — $1.99',
  },
  vi: {
    'Hub': 'Trang chủ', 'Photo 3D': 'Ảnh 3D', 'Vocal AI': 'Giọng AI', 'Video': 'Video',
    'Install App': 'Cài App', 'Stats': 'Thống kê', 'Share B/A': 'Chia sẻ T/S',
    'Upload Photo': 'Tải ảnh lên', 'Upload Video': 'Tải video lên',
    '$1.99 Lifetime VIP': 'VIP trọn đời $1.99', 'VIP ACTIVE • LIFETIME': 'VIP ĐÃ KÍCH HOẠT',
    'Open Photo 3D Darkroom': 'Mở phòng ảnh 3D', 'Open Vocal Studio': 'Mở phòng thu giọng',
    'Open Video Cinema Studio': 'Mở phòng dựng Video',
    'Unlock All-Access Lifetime VIP — $1.99': 'Mở khóa VIP trọn đời 3-in-1 — $1.99',
    'One Lifetime Key Unlocks All 3 Studios Forever': '1 mã duy nhất mở trọn đời cả 3 công cụ',
    '3-in-1 Studio • Zero Subscriptions • Zero Watermarks': 'Studio 3-trong-1 • Không thuê bao • Không watermark',
    'Pro Photo, Vocal & Video in Your Browser.': 'Chỉnh Ảnh, Giọng & Video chuyên nghiệp ngay trên trình duyệt.',
    'Split Before/After': 'So sánh Trước/Sau', 'Interactive 3D Light Orb': 'Đèn 3D kéo thả',
    'Inspect Depth Map': 'Bản đồ chiều sâu', 'Inspect Normal Map': 'Bản đồ pháp tuyến',
    'OCR Scan': 'Quét OCR', 'Pixel Loupe': 'Kính lúp Pixel', 'Safe Grid': 'Khung an toàn',
    'Clean & Look': 'Cơ bản & Màu', '★ 3D Light': '★ Đèn 3D', 'f/1.4 & Film': 'f/1.4 & Film',
    'Face & MP': 'Mặt & MP', 'Free Clean HD': 'Clean HD miễn phí', 'Reset': 'Đặt lại',
    'Shadow Rescue': 'Kéo sáng vùng tối', 'Night Denoise': 'Khử nhiễu đêm', 'Clarity': 'Độ sắc nét',
    'Color Warmth': 'Độ ấm màu', 'Contrast': 'Tương phản', 'OCR Ultra-Crisp Deblur': 'Làm nét chữ OCR',
    '12 Viral Internet Presets': '12 Mẫu màu thịnh hành', 'AI Face Fix': 'Sửa lệch mặt AI',
    'Keep 100% original facial identity when AI-edited photos (Gemini/Midjourney) drift faces on zoom.': 'Giữ chuẩn 100% nét mặt gốc khi ảnh AI (Gemini/Midjourney) đổi đồ hoặc xóa nền bị lệch mặt khi zoom lớn.',
    '+ Upload Original Face (Ref)': '+ Tải ảnh mặt gốc (Ref)', 'No reference face selected yet': 'Chưa chọn ảnh mặt gốc',
    'Restore Original Face (Anti-Drift)': 'Khôi phục nét mặt gốc (Anti-Drift)',
    'Click OCR Scan to measure sharpness & detail zones.': 'Bấm Quét OCR để đo độ nét & vùng chi tiết.',
    'Face Lock Strength': 'Độ khóa nét mặt', 'Skin Color Match': 'Cân màu da',
    'Edge Feather': 'Làm mềm viền', 'Face Scale': 'Tỉ lệ mặt',
    'Lighting Rigs': 'Bộ đèn 3D', '3D Light Intensity': 'Cường độ đèn 3D', 'Light Height (Z)': 'Độ cao đèn (Z)',
    'Background Mood Dim': 'Làm tối hậu cảnh', 'Optical DSLR Lens Bokeh': 'Xóa phông DSLR',
    'Aperture': 'Khẩu độ', 'Focus Depth': 'Điểm lấy nét', 'Cinema Film Stock': 'Màu phim rạp',
    'IG / FB / TikTok Templates': 'Mẫu đăng IG / FB / TikTok', 'Social Border Frame': 'Khung viền mạng XH',
    'Target Megapixels': 'Megapixel mục tiêu', 'Export Format': 'Định dạng xuất',
    'Split': 'Chia đôi', 'Graded': 'Đã chỉnh', 'Original': 'Gốc',
    'Play': 'Phát', 'Loop': 'Lặp', 'Audio On': 'Bật tiếng',
    'Presets': 'Mẫu màu', 'Clean ($0)': 'Miễn phí', '★ Cinema': '★ Điện ảnh', 'Social & MP': 'Mạng XH & MP',
    '12 Viral Internet Looks': '12 Mẫu màu hot', 'Exposure': 'Phơi sáng', 'Saturation': 'Bão hòa',
    'Warmth / Temp': 'Nhiệt độ màu', 'Clarity & Sharpen': 'Độ nét & Chi tiết',
    '35mm Halation Glow': 'Quầng sáng 35mm', 'Key Spotlight Orb': 'Đèn Spotlight',
    'Film Grain Texture': 'Hạt phim', 'Voice Denoise & Level': 'Lọc ồn giọng nói',
    'Voice Clarity Boost': 'Tăng độ rõ giọng', 'Studio Space Reverb': 'Vang phòng thu',
    'Target Megapixels / Res': 'Megapixel / Độ phân giải', 'Format': 'Định dạng',
    'Grab Current Frame Snapshot (.png)': 'Chụp khung hình hiện tại (.png)',
    'Export Clean HD (1080p) — Free ($0)': 'Xuất Clean HD (1080p) — Miễn phí',
    'Export 4K Cinema Master (60fps) — $1.99 Lifetime': 'Xuất Master 4K (60fps) — $1.99 trọn đời',
    'Click OCR Scan to measure frame sharpness & detail zones.': 'Bấm Quét OCR để đo độ nét khung hình.',
    'Demo Takes (1-Click)': 'Bản thu mẫu (1 chạm)', 'Import Audio / Video': 'Tải Audio / Video',
    'Live Mic': 'Thu trực tiếp', 'Drop vocal take or click to browse': 'Thả file thu âm hoặc bấm để chọn',
    '✦ HD Sharpen': '✦ Tăng nét HD', '✿ Beauty & Blush': '✿ Làm đẹp & Má hồng', '✎ Magic Eraser': '✎ Xóa vật thể',
    '❖ Outfit Studio': '❖ Đổi trang phục', '★ Auto Cinema': '★ Tự động điện ảnh', '↶ Undo': '↶ Hoàn tác',
    'Apply Beauty': 'Áp dụng làm đẹp', 'Erase Object': 'Xóa vật thể', 'Apply Outfit': 'Đổi trang phục',
    'Clear Mask': 'Xóa nét vẽ', 'Beauty & Rosy Glow': 'Làm đẹp & Má hồng', 'HD Detail Sharpen': 'Tăng độ sắc nét HD',
    'Home': 'Trang chủ', 'Discover': 'Khám phá', 'Collage': 'Ghép ảnh', 'Me': 'Tôi',
    'Photo': 'Chỉnh ảnh', 'Edit Video': 'Dựng Video', 'Beautify': 'Làm đẹp',
    'Video Retouch': 'Chỉnh mặt Video', 'HD Enhancer': 'Tăng nét HD', '3D Relight': 'Đèn 3D',
    'f/1.4 Bokeh': 'Xóa phông f/1.4', 'Social Format': 'Cỡ IG/FB', 'Trending': 'Thịnh hành',
    'Favorites': 'Đã lưu', 'Templates': 'Mẫu ghép', 'PicStrip': 'Dải ảnh',
    'Save Collage': 'Lưu ảnh ghép', 'Try': 'Thử ngay',
    'Refresh Telemetry': 'Làm mới số liệu', 'Close': 'Đóng',
  },
  ja: {
    'Hub': 'ホーム', 'Photo 3D': '写真 3D', 'Vocal AI': '音声 AI', 'Video': '動画',
    'Install App': 'アプリ追加', 'Stats': '統計', 'Upload Photo': '写真読込', 'Upload Video': '動画読込',
    '$1.99 Lifetime VIP': '永久VIP $1.99', 'VIP ACTIVE • LIFETIME': 'VIP有効・永久',
    'OCR Scan': 'OCRスキャン', 'Pixel Loupe': 'ルーペ', 'Safe Grid': '安全枠',
    'Shadow Rescue': 'シャドウ補正', 'Contrast': 'コントラスト', 'Clarity': '明瞭度',
    '12 Viral Internet Presets': '12の人気プリセット', 'AI Face Fix': 'AI顔補正',
    'Split': '比較', 'Graded': '編集後', 'Original': '元画像',
    'Play': '再生', 'Loop': 'ループ', 'Presets': 'プリセット', 'Social & MP': 'SNS・MP',
    'IG / FB / TikTok Templates': 'IG / FB / TikTok テンプレート',
    'Export Clean HD (1080p) — Free ($0)': '無料HD出力 (1080p)',
    'Export 4K Cinema Master (60fps) — $1.99 Lifetime': '4Kシネマ出力 (60fps) — $1.99',
  },
  ko: {
    'Hub': '홈', 'Photo 3D': '사진 3D', 'Vocal AI': '보컬 AI', 'Video': '비디오',
    'Install App': '앱 설치', 'Stats': '통계', 'Upload Photo': '사진 업로드', 'Upload Video': '영상 업로드',
    '$1.99 Lifetime VIP': '평생 VIP $1.99', 'VIP ACTIVE • LIFETIME': 'VIP 활성 • 평생',
    'OCR Scan': 'OCR 스캔', 'Pixel Loupe': '픽셀 돋보기', 'Safe Grid': '안전 가이드',
    'Shadow Rescue': '어두운 영역 복구', 'Contrast': '대비', 'Clarity': '선명도',
    '12 Viral Internet Presets': '12개 인기 프리셋', 'AI Face Fix': 'AI 얼굴 보정',
    'Split': '비교', 'Graded': '보정됨', 'Original': '원본',
    'Play': '재생', 'Loop': '반복', 'Presets': '프리셋', 'Social & MP': 'SNS & MP',
    'IG / FB / TikTok Templates': 'IG / FB / TikTok 템플릿',
    'Export Clean HD (1080p) — Free ($0)': '무료 HD 내보내기 (1080p)',
    'Export 4K Cinema Master (60fps) — $1.99 Lifetime': '4K 마스터 (60fps) — $1.99',
  },
  zh: {
    'Hub': '主页', 'Photo 3D': '照片 3D', 'Vocal AI': '人声 AI', 'Video': '视频',
    'Install App': '安装应用', 'Stats': '统计', 'Upload Photo': '上传照片', 'Upload Video': '上传视频',
    '$1.99 Lifetime VIP': '终身VIP $1.99', 'VIP ACTIVE • LIFETIME': 'VIP已激活 • 终身',
    'OCR Scan': 'OCR扫描', 'Pixel Loupe': '像素放大镜', 'Safe Grid': '安全框',
    'Shadow Rescue': '暗部提亮', 'Contrast': '对比度', 'Clarity': '清晰度',
    'OCR Ultra-Crisp Deblur': 'OCR超清锐化',
    '12 Viral Internet Presets': '12款网红滤镜', 'AI Face Fix': 'AI防崩脸修复',
    'IG / FB / TikTok Templates': 'IG / FB / 抖音模板', 'Social Border Frame': '社交边框',
    'Target Megapixels': '目标像素(MP)', 'Export Format': '导出格式',
    'Split': '对比', 'Graded': '调色后', 'Original': '原片',
    'Play': '播放', 'Loop': '循环', 'Presets': '预设', 'Social & MP': '社交与MP',
    'Export Clean HD (1080p) — Free ($0)': '免费导出高清 (1080p)',
    'Export 4K Cinema Master (60fps) — $1.99 Lifetime': '导出4K电影母版 — $1.99终身',
  },
  pt: {
    'Hub': 'Início', 'Photo 3D': 'Foto 3D', 'Vocal AI': 'Voz IA', 'Video': 'Vídeo',
    'Install App': 'Instalar', 'Stats': 'Estatísticas', 'Upload Photo': 'Enviar Foto', 'Upload Video': 'Enviar Vídeo',
    '$1.99 Lifetime VIP': 'VIP Vitalício $1.99', 'VIP ACTIVE • LIFETIME': 'VIP ATIVO • VITALÍCIO',
    'OCR Scan': 'Scan OCR', 'Pixel Loupe': 'Lupa Pixel', 'Safe Grid': 'Grade Segura',
    'Shadow Rescue': 'Resgate sombras', 'Contrast': 'Contraste', 'Clarity': 'Clareza',
    '12 Viral Internet Presets': '12 Presets Virais', 'AI Face Fix': 'Corrigir Rosto IA',
    'IG / FB / TikTok Templates': 'Modelos IG / FB / TikTok',
    'Split': 'Dividir', 'Graded': 'Editado', 'Original': 'Original',
    'Play': 'Reproduzir', 'Loop': 'Repetir', 'Presets': 'Presets', 'Social & MP': 'Social e MP',
    'Export Clean HD (1080p) — Free ($0)': 'Exportar HD Grátis ($0)',
    'Export 4K Cinema Master (60fps) — $1.99 Lifetime': 'Exportar 4K (60fps) — $1.99',
  },
  it: {
    'Hub': 'Home', 'Photo 3D': 'Foto 3D', 'Vocal AI': 'Voce IA', 'Video': 'Video',
    'Install App': 'Installa', 'Stats': 'Statistiche', 'Upload Photo': 'Carica Foto', 'Upload Video': 'Carica Video',
    '$1.99 Lifetime VIP': 'VIP a vita $1.99', 'VIP ACTIVE • LIFETIME': 'VIP ATTIVO • A VITA',
    'OCR Scan': 'Scansione OCR', 'Pixel Loupe': 'Lente Pixel', 'Safe Grid': 'Griglia Sicura',
    'Shadow Rescue': 'Recupero ombre', 'Contrast': 'Contrasto', 'Clarity': 'Nitidezza',
    '12 Viral Internet Presets': '12 Preset Virali', 'AI Face Fix': 'Correggi Viso IA',
    'IG / FB / TikTok Templates': 'Modelli IG / FB / TikTok',
    'Split': 'Dividi', 'Graded': 'Modificato', 'Original': 'Originale',
    'Play': 'Riproduci', 'Loop': 'Ripeti', 'Presets': 'Preset', 'Social & MP': 'Social e MP',
    'Export Clean HD (1080p) — Free ($0)': 'Esporta HD Gratis ($0)',
    'Export 4K Cinema Master (60fps) — $1.99 Lifetime': 'Esporta 4K (60fps) — $1.99',
  },
};

export function detectInitialLanguage() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved && SUPPORTED_LANGUAGES.some((l) => l.code === saved)) {
      return saved;
    }
  } catch {
    // ignore
  }
  const nav = (navigator.language || 'en').slice(0, 2).toLowerCase();
  return SUPPORTED_LANGUAGES.some((l) => l.code === nav) ? nav : 'en';
}

function normalizeText(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

export function applyLanguage(lang) {
  const code = SUPPORTED_LANGUAGES.some((l) => l.code === lang) ? lang : 'en';
  const dict = TRANSLATIONS[code] || {};
  try {
    localStorage.setItem(LANG_KEY, code);
  } catch {
    // ignore
  }
  document.documentElement.lang = code;

  // Translate leaf UI elements reversibly using stored original English string
  const nodes = document.querySelectorAll('button, a, label, h1, h2, h3, p, span, li, strong, option, div.hero-eyebrow, div.bundle-title, div.ocr-metrics-bar');
  for (const el of nodes) {
    if (el.id === 'lang-select' || el.closest('#lang-select')) continue;
    // Skip elements that contain child elements so icons/SVGs/badges are never wiped
    if (el.children.length > 0) continue;

    if (el.dataset.i18nOrigText === undefined) {
      const raw = normalizeText(el.textContent);
      if (!raw) continue;
      el.dataset.i18nOrigText = raw;
    }

    const orig = el.dataset.i18nOrigText;
    if (code === 'en') {
      el.textContent = orig;
    } else if (dict[orig]) {
      el.textContent = dict[orig];
    } else {
      el.textContent = orig;
    }
  }

  const sel = document.getElementById('lang-select');
  if (sel && sel.value !== code) {
    sel.value = code;
  }
  window.dispatchEvent(new CustomEvent('lumina:langchange', { detail: { lang: code } }));
  return code;
}

export function initI18n() {
  const sel = document.getElementById('lang-select');
  const mq = window.matchMedia ? window.matchMedia('(max-width: 1360px)') : null;
  const renderOptions = (activeCode) => {
    if (!sel) return;
    const compact = Boolean(mq && mq.matches);
    sel.innerHTML = SUPPORTED_LANGUAGES
      .map((l) => `<option value="${l.code}">${compact ? l.code.toUpperCase() : l.label}</option>`)
      .join('');
    sel.value = activeCode;
  };
  const initial = detectInitialLanguage();
  if (sel) {
    renderOptions(initial);
    sel.addEventListener('change', () => applyLanguage(sel.value));
    if (mq && typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', () => renderOptions(sel.value || initial));
    }
  }
  applyLanguage(initial);
  return initial;
}
