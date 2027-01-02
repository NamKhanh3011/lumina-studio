"""Idempotent Android Manifest, theme colors, icons, splash & Gradle patcher for Lumina3D Studio.

Run after `npx cap add android` / `npx cap sync android`:
    python3 scripts/patch_android_manifest.py
    python3 scripts/patch_android_manifest.py --android-dir /path/to/mock/android
"""

from __future__ import annotations

import argparse
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageOps

ANDROID_NS = "http://schemas.android.com/apk/res/android"
ET.register_namespace("android", ANDROID_NS)

VERSION_CODE = 30200
VERSION_NAME = "3.2.0"

DARK_BG = "#090A0D"
ACCENT_HEX = "#E11D48"

REQUIRED_PERMISSIONS: list[tuple[str, dict[str, str]]] = [
    ("android.permission.INTERNET", {}),
    ("android.permission.RECORD_AUDIO", {}),
    ("android.permission.MODIFY_AUDIO_SETTINGS", {}),
    ("android.permission.CAMERA", {}),
    ("android.permission.VIBRATE", {}),
    ("android.permission.READ_MEDIA_IMAGES", {}),
    ("android.permission.READ_MEDIA_VIDEO", {}),
    ("android.permission.READ_MEDIA_AUDIO", {}),
    ("android.permission.READ_EXTERNAL_STORAGE", {"maxSdkVersion": "32"}),
    ("android.permission.WRITE_EXTERNAL_STORAGE", {"maxSdkVersion": "29"}),
]

OPTIONAL_FEATURES: list[str] = [
    "android.hardware.microphone",
    "android.hardware.camera",
]

MIPMAP_DEFAULT_SIZES: dict[str, int] = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}


def _attr(name: str) -> str:
    return f"{{{ANDROID_NS}}}{name}"


def patch_manifest(manifest_path: Path) -> int:
    if not manifest_path.is_file():
        print(f"[skip] AndroidManifest.xml not found: {manifest_path}")
        return 0

    tree = ET.parse(manifest_path)
    root = tree.getroot()

    existing_perms: dict[str, ET.Element] = {}
    for el in root.findall("uses-permission"):
        name = el.get(_attr("name"))
        if name:
            existing_perms[name] = el

    added = 0
    for perm_name, extra_attrs in REQUIRED_PERMISSIONS:
        if perm_name in existing_perms:
            el = existing_perms[perm_name]
        else:
            el = ET.Element("uses-permission")
            el.set(_attr("name"), perm_name)
            root.insert(0, el)
            added += 1
        for k, v in extra_attrs.items():
            el.set(_attr(k), v)

    existing_features = {
        el.get(_attr("name")): el
        for el in root.findall("uses-feature")
        if el.get(_attr("name"))
    }
    feat_added = 0
    for feat_name in OPTIONAL_FEATURES:
        if feat_name in existing_features:
            existing_features[feat_name].set(_attr("required"), "false")
        else:
            el = ET.Element("uses-feature")
            el.set(_attr("name"), feat_name)
            el.set(_attr("required"), "false")
            root.append(el)
            feat_added += 1

    app_el = root.find("application")
    if app_el is not None:
        app_el.set(_attr("usesCleartextTraffic"), "false")
        app_el.set(_attr("requestLegacyExternalStorage"), "true")

    ET.indent(tree, space="    ")
    tree.write(manifest_path, encoding="utf-8", xml_declaration=True)
    print(f"[ok] Patched {manifest_path} (+{added} permissions, +{feat_added} optional features)")
    return added + feat_added


def patch_colors_xml(values_dir: Path) -> None:
    values_dir.mkdir(parents=True, exist_ok=True)
    ic_bg_path = values_dir / "ic_launcher_background.xml"
    has_separate_ic_bg = ic_bg_path.is_file()

    if has_separate_ic_bg:
        bg_tree = ET.parse(ic_bg_path)
        bg_root = bg_tree.getroot()
        bg_el = next((el for el in bg_root.findall("color") if el.get("name") == "ic_launcher_background"), None)
        if bg_el is not None:
            bg_el.text = DARK_BG
        else:
            el = ET.SubElement(bg_root, "color", {"name": "ic_launcher_background"})
            el.text = DARK_BG
        ET.indent(bg_tree, space="    ")
        bg_tree.write(ic_bg_path, encoding="utf-8", xml_declaration=True)
        print(f"[ok] Updated {ic_bg_path} (ic_launcher_background={DARK_BG})")

    colors_path = values_dir / "colors.xml"
    desired = {
        "colorPrimary": DARK_BG,
        "colorPrimaryDark": DARK_BG,
        "colorAccent": ACCENT_HEX,
    }
    if not has_separate_ic_bg:
        desired["ic_launcher_background"] = DARK_BG

    if colors_path.is_file():
        tree = ET.parse(colors_path)
        root = tree.getroot()
    else:
        root = ET.Element("resources")
        tree = ET.ElementTree(root)

    existing = {el.get("name"): el for el in root.findall("color") if el.get("name")}
    if has_separate_ic_bg and "ic_launcher_background" in existing:
        root.remove(existing.pop("ic_launcher_background"))

    for name, value in desired.items():
        if name in existing:
            existing[name].text = value
        else:
            el = ET.SubElement(root, "color", {"name": name})
            el.text = value

    ET.indent(tree, space="    ")
    tree.write(colors_path, encoding="utf-8", xml_declaration=True)
    print(f"[ok] Updated {colors_path}")


def patch_styles_xml(values_dir: Path) -> None:
    styles_path = values_dir / "styles.xml"
    if not styles_path.is_file():
        print(f"[skip] styles.xml not found: {styles_path}")
        return

    tree = ET.parse(styles_path)
    root = tree.getroot()
    updated = 0
    for style_el in root.findall("style"):
        name = style_el.get("name", "")
        if "NoActionBarLaunch" in name or name == "AppTheme":
            items = {i.get("name"): i for i in style_el.findall("item") if i.get("name")}
            bg_item = items.get("android:windowBackground")
            if bg_item is not None and "NoActionBarLaunch" in name:
                # Preserve Capacitor splash drawable if already set; otherwise use dark bg
                if not (bg_item.text or "").strip():
                    bg_item.text = DARK_BG
                    updated += 1
            elif bg_item is None and name == "AppTheme":
                item = ET.SubElement(style_el, "item", {"name": "android:windowBackground"})
                item.text = DARK_BG
                updated += 1
            if "NoActionBarLaunch" in name:
                for attr_name in ("android:statusBarColor", "android:navigationBarColor"):
                    if attr_name in items:
                        items[attr_name].text = DARK_BG
                    else:
                        el = ET.SubElement(style_el, "item", {"name": attr_name})
                        el.text = DARK_BG
                    updated += 1

    ET.indent(tree, space="    ")
    tree.write(styles_path, encoding="utf-8", xml_declaration=True)
    print(f"[ok] Updated {styles_path} ({updated} dark theme items)")


def _fit_splash(src: Image.Image, width: int, height: int) -> Image.Image:
    """Place portrait splash cleanly on dark #090A0D background without distortion."""
    rgb = Image.new("RGBA", (width, height), (9, 10, 13, 255))
    if height >= width:
        fitted = ImageOps.fit(src, (width, height), method=Image.Resampling.LANCZOS)
        return fitted.convert("RGBA")
    # Landscape splash: keep centered logo area crisp with dark letterbox
    target_h = height
    scale = target_h / src.height
    target_w = max(1, int(round(src.width * scale)))
    if target_w > width:
        scale = width / src.width
        target_w = width
        target_h = max(1, int(round(src.height * scale)))
    resized = src.resize((target_w, target_h), Image.Resampling.LANCZOS).convert("RGBA")
    rgb.paste(resized, ((width - target_w) // 2, (height - target_h) // 2), resized)
    return rgb


def patch_icons_and_splash(res_dir: Path, icons_dir: Path) -> tuple[int, int]:
    icon_src_path = icons_dir / "icon-512.png"
    maskable_src_path = icons_dir / "icon-512-maskable.png"
    splash_src_path = icons_dir / "splash-portrait.png"

    icons_written = 0
    splashes_written = 0

    if not res_dir.is_dir():
        print(f"[skip] res directory not found: {res_dir}")
        return 0, 0

    if icon_src_path.is_file() and maskable_src_path.is_file():
        icon_src = Image.open(icon_src_path).convert("RGBA")
        mask_src = Image.open(maskable_src_path).convert("RGBA")

        for mip_dir in sorted(res_dir.glob("mipmap-*")):
            if not mip_dir.is_dir():
                continue
            default_sz = MIPMAP_DEFAULT_SIZES.get(mip_dir.name)
            for fname, src_img in (
                ("ic_launcher.png", icon_src),
                ("ic_launcher_round.png", icon_src),
                ("ic_launcher_foreground.png", mask_src),
            ):
                target = mip_dir / fname
                if target.is_file():
                    with Image.open(target) as existing:
                        size = existing.size
                elif default_sz and fname != "ic_launcher_foreground.png":
                    size = (default_sz, default_sz)
                else:
                    continue
                resized = src_img.resize(size, Image.Resampling.LANCZOS)
                resized.save(target, format="PNG")
                icons_written += 1

    if splash_src_path.is_file():
        splash_src = Image.open(splash_src_path).convert("RGBA")
        for splash_path in sorted(res_dir.glob("drawable*/splash.png")):
            with Image.open(splash_path) as existing:
                w, h = existing.size
            out = _fit_splash(splash_src, w, h)
            out.save(splash_path, format="PNG")
            splashes_written += 1

    print(f"[ok] Updated {icons_written} mipmap icon PNGs & {splashes_written} splash PNGs")
    return icons_written, splashes_written


def patch_build_gradle(gradle_path: Path) -> None:
    if not gradle_path.is_file():
        print(f"[skip] build.gradle not found: {gradle_path}")
        return

    text = gradle_path.read_text(encoding="utf-8")
    new_text, c1 = re.subn(r"\bversionCode\s+\d+", f"versionCode {VERSION_CODE}", text, count=1)
    new_text, c2 = re.subn(
        r'\bversionName\s+["\'][^"\']+["\']',
        f'versionName "{VERSION_NAME}"',
        new_text,
        count=1,
    )
    if c1 or c2:
        gradle_path.write_text(new_text, encoding="utf-8")
        print(f"[ok] Patched {gradle_path} (versionCode={VERSION_CODE}, versionName={VERSION_NAME})")
    else:
        print(f"[skip] versionCode/versionName not matched in {gradle_path}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Patch Capacitor Android project for Lumina3D Studio.")
    parser.add_argument(
        "--android-dir",
        type=Path,
        default=None,
        help="Path to generated Capacitor android directory (default: <repo>/android)",
    )
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parent.parent
    android_dir = (args.android_dir or (repo_root / "android")).resolve()
    icons_dir = repo_root / "frontend" / "icons"

    if not android_dir.is_dir():
        print(f"[error] Android directory does not exist yet: {android_dir}", file=sys.stderr)
        print("        Run `npx cap add android` first.", file=sys.stderr)
        return 1

    app_main = android_dir / "app" / "src" / "main"
    res_dir = app_main / "res"

    patch_manifest(app_main / "AndroidManifest.xml")
    patch_colors_xml(res_dir / "values")
    patch_styles_xml(res_dir / "values")
    patch_icons_and_splash(res_dir, icons_dir)
    patch_build_gradle(android_dir / "app" / "build.gradle")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
