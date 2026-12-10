import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

import pymupdf

from export import OUT


PROFILE = OUT.parent / "lo-profile"
MAC_RESOURCES = Path("/Applications/LibreOffice.app/Contents/Resources")


def mac_headless_options(env):
    # The native Mac spell checker initializes AppKit even in headless Writer.
    services = MAC_RESOURCES / "services" / "services.rdb"
    registry = ET.parse(services)
    components = registry.getroot()
    for component in list(components):
        for implementation in list(component):
            if implementation.get("name") == "org.openoffice.lingu.MacOSXSpellChecker":
                component.remove(implementation)
        if not len(component):
            components.remove(component)
    ET.register_namespace("", "http://openoffice.org/2010/uno-components")
    registry_path = PROFILE / "headless-services.rdb"
    registry.write(registry_path, encoding="utf-8", xml_declaration=True)

    fonts = ET.Element("fontconfig")
    for directory in ("/System/Library/Fonts", "/System/Library/Fonts/Supplemental",
                      "/Library/Fonts", str(MAC_RESOURCES / "fonts")):
        ET.SubElement(fonts, "dir").text = directory
    ET.SubElement(fonts, "cachedir", prefix="xdg").text = "fontconfig"
    alias = ET.SubElement(fonts, "alias")
    ET.SubElement(alias, "family").text = "SimSun"
    ET.SubElement(ET.SubElement(alias, "prefer"), "family").text = "Songti SC"
    fonts_path = PROFILE / "fonts.conf"
    ET.ElementTree(fonts).write(fonts_path, encoding="utf-8", xml_declaration=True)
    env["FONTCONFIG_FILE"] = str(fonts_path)
    return [f"-env:URE_MORE_SERVICES={registry_path.as_uri()}"]


def main():
    env = os.environ.copy()
    cache = PROFILE / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    env["XDG_CACHE_HOME"] = str(cache)
    flags = [f"-env:UserInstallation={PROFILE.as_uri()}"]
    if sys.platform == "darwin" and MAC_RESOURCES.is_dir():
        flags.extend(mac_headless_options(env))
    version = subprocess.check_output(["soffice", *flags, "--version"], env=env, text=True)
    print(version.strip(), flush=True)

    names = ["formula-check", "sample-paper"]
    preview = OUT / "preview"
    preview.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="render-", dir=OUT) as directory:
        subprocess.run(["soffice", *flags, "--headless", "--nologo", "--norestore",
                        "--convert-to", "pdf:writer_pdf_Export", "--outdir", directory,
                        *(str(OUT / f"{name}.docx") for name in names)], env=env, check=True)
        for name in names:
            path = Path(directory) / f"{name}.pdf"
            with pymupdf.open(path) as pdf:
                print(f"{path.name}: {len(pdf)} 页")
                for previous in preview.glob(f"{name}-*.png"):
                    previous.unlink()
                for page in pdf:
                    page.get_pixmap(dpi=144).save(preview / f"{name}-{page.number + 1}.png")
            path.replace(OUT / path.name)


if __name__ == "__main__":
    main()
