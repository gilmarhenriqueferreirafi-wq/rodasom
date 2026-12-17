"""Check requirements.txt without requiring a globally installed packaging package."""

from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

try:
    from pip._vendor.packaging.requirements import Requirement
except ImportError as exc:
    print(f"Nao foi possivel verificar as dependencias: {exc}")
    raise SystemExit(1)


def main():
    requirements_file = Path(__file__).resolve().parent.parent / "requirements.txt"
    requirements = [
        Requirement(line.strip())
        for line in requirements_file.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    ]
    missing_or_old = []

    for requirement in requirements:
        if requirement.marker and not requirement.marker.evaluate():
            continue
        try:
            installed = version(requirement.name)
        except PackageNotFoundError:
            missing_or_old.append(requirement.name)
            continue
        if requirement.specifier and not requirement.specifier.contains(
            installed, prereleases=True
        ):
            missing_or_old.append(requirement.name)

    if missing_or_old:
        print(
            "Dependencias ausentes ou abaixo da versao minima: "
            + ", ".join(missing_or_old)
        )
        return 1
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError) as exc:
        print(f"Nao foi possivel verificar as dependencias: {exc}")
        raise SystemExit(1) from exc
