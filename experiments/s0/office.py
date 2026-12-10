"""Run LibreOffice with writeable paths and a macOS headless configuration."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
from xml.etree import ElementTree as ET


class Office:
    def __init__(self, out):
        executable = shutil.which("soffice")
        if executable is None:
            raise RuntimeError("soffice was not found on PATH")
        self.env = dict(os.environ)
        for variable, directory in (
            ("XDG_CACHE_HOME", "cache"), ("XDG_CONFIG_HOME", "config"),
            ("XDG_DATA_HOME", "data"), ("TMPDIR", "temp"),
        ):
            path = out / directory
            path.mkdir(exist_ok=True)
            self.env[variable] = str(path)
        self.base = [
            executable, f"-env:UserInstallation={(out / 'lo-profile').as_uri()}",
            "--headless", "--norestore",
        ]
        if sys.platform == "darwin":
            resources = Path(
                self.env.get("S0_LO_RESOURCES", "/Applications/LibreOffice.app/Contents/Resources")
            ).resolve()
            self.configure_macos(out, resources)

    def configure_macos(self, out, resources):
        # MacSpellChecker calls AppKit even when Writer uses the headless VCL plugin.
        services = resources / "services"
        registry = ET.parse(services / "services.rdb")
        for component in list(registry.getroot()):
            for implementation in list(component):
                if implementation.get("name") == "org.openoffice.lingu.MacOSXSpellChecker":
                    component.remove(implementation)
            if not len(component):
                registry.getroot().remove(component)
        headless = out / "headless-services.rdb"
        registry.write(headless, encoding="utf-8", xml_declaration=True)
        extra = [file.as_uri() for file in sorted(services.glob("*.rdb")) if file.name != "services.rdb"]
        service_list = " ".join([headless.as_uri(), *extra])
        self.base.insert(1, f"-env:URE_MORE_SERVICES={service_list}")
        self.env["SAL_USE_VCLPLUGIN"] = "svp"

        config = ET.Element("fontconfig")
        for directory in ("/System/Library/Fonts", "/Library/Fonts", resources / "fonts"):
            ET.SubElement(config, "dir").text = str(directory)
        ET.SubElement(config, "cachedir", {"prefix": "xdg"}).text = "fontconfig"
        for source, target in (("SimSun", "Songti SC"), ("SimHei", "Heiti SC")):
            alias = ET.SubElement(config, "alias")
            ET.SubElement(alias, "family").text = source
            ET.SubElement(ET.SubElement(alias, "prefer"), "family").text = target
        fonts = out / "fonts.conf"
        fonts.write_bytes(b'<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">\n' + ET.tostring(config))
        self.env["FONTCONFIG_FILE"] = str(fonts)

    def convert(self, sources, target, directory, *, check=True):
        args = [*self.base, "--convert-to", target, "--outdir", str(directory)]
        result = subprocess.run(
            [*args, *map(str, sources)], env=self.env,
            capture_output=True, text=True, timeout=180,
        )
        if result.returncode and check:
            raise RuntimeError(result.stderr or result.stdout)
        return result.stdout + result.stderr
