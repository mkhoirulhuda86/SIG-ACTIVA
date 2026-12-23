#!/usr/bin/env python3
"""Dependency/source policy checks. No third-party runtime dependencies."""
import argparse
import json
import pathlib
import re
import subprocess
import sys

APPROVED_TARBALL = 'https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz'
APPROVED_INTEGRITY = 'sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA=='
SECRET_SUFFIXES = {'.pfx', '.p12', '.key'}
SECRET_PATTERNS = (
    re.compile(rb'(?m)^-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----\r?\n[A-Za-z0-9+/=]{32,}'),
    re.compile(rb'\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{82})\b'),
    re.compile(rb'\b(?:AKIA|ASIA)[A-Z0-9]{16}\b'),
)
BLOCKED_SUFFIXES = {'.exe', '.dll', '.msi', '.msix', '.scr', '.com', '.sys', '.ocx', '.cpl', '.nsi', '.nsh', '.zip', '.7z', '.rar'}
VERSION_SPEC = re.compile(r'^[~^<>=*\d][\d\w.*~^<>=| +\-]*$')

def dependency_errors(root):
    errors = []
    data = json.loads((root / 'package.json').read_text())
    for section in ('dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'):
        for name, spec in data.get(section, {}).items():
            if name == 'xlsx' and spec == APPROVED_TARBALL:
                continue
            if not isinstance(spec, str) or not VERSION_SPEC.fullmatch(spec):
                errors.append(f'unapproved dependency source: {section}/{name}')
    lock = (root / 'pnpm-lock.yaml').read_text()
    resolutions = [line.strip() for line in lock.splitlines() if re.match(r'^\s+resolution:', line)]
    if not resolutions:
        errors.append('missing lockfile package resolutions')
    for line in resolutions:
        if not re.search(r'integrity: sha(?:256|384|512)-[A-Za-z0-9+/=]+', line):
            errors.append('lockfile resolution lacks integrity')
        if 'tarball:' in line and not (APPROVED_TARBALL in line and APPROVED_INTEGRITY in line and re.fullmatch(r'resolution: \{integrity: '+re.escape(APPROVED_INTEGRITY)+r', tarball: '+re.escape(APPROVED_TARBALL)+r'\}', line)):
            errors.append('unapproved lockfile tarball')
    for path in sorted((root / '.github/workflows').glob('*.y*ml')):
        for line in path.read_text().splitlines():
            if re.match(r'^\s*pull_request_target:', line):
                errors.append(f'privileged PR workflow forbidden: {path.name}')
            match = re.match(r'^\s*(?:-\s*)?uses:\s*([^\s#]+)', line)
            if match and not match.group(1).startswith('./') and not re.fullmatch(r'[A-Za-z0-9_.\-/]+@[0-9a-f]{40}', match.group(1)):
                errors.append(f'unpinned external Action: {path.name}')
    return errors

def binary_errors(root, paths):
    errors = []
    for name in paths:
        p = pathlib.PurePosixPath(name)
        if p.suffix.lower() in SECRET_SUFFIXES or (p.name.startswith('.env') and not p.name.endswith('.example')):
            errors.append(f'sensitive credential file: {name}')
            continue
        if p.suffix.lower() in BLOCKED_SUFFIXES or 'spiderbanner.dll' in name.lower():
            errors.append(f'unreviewed native/installer/archive file: {name}')
            continue
        file = root / name
        if file.is_symlink():
            errors.append(f'unreviewed symbolic link: {name}')
            continue
        if not file.is_file():
            continue
        if file.stat().st_size <= 2 * 1024 * 1024:
            data = file.read_bytes()
            if any(pattern.search(data) for pattern in SECRET_PATTERNS):
                errors.append(f'possible credential material: {name}')
        with file.open('rb') as stream:
            header = stream.read(64)
            if header[:2] == b'MZ' and len(header) == 64:
                offset = int.from_bytes(header[60:64], 'little')
                if 64 <= offset <= 1024 * 1024:
                    stream.seek(offset)
                    if stream.read(4) == b'PE\0\0':
                        errors.append(f'PE executable disguised as source/data: {name}')
    return errors

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=pathlib.Path, default=pathlib.Path.cwd())
    parser.add_argument('--tracked', action='store_true', help='inspect all git-tracked files')
    args = parser.parse_args()
    errors = dependency_errors(args.root)
    if args.tracked:
        raw = subprocess.check_output(['git', 'ls-files', '-z'], cwd=args.root)
        errors.extend(binary_errors(args.root, [x.decode('utf-8') for x in raw.split(b'\0') if x]))
    if errors:
        print('\n'.join(sorted(set(errors))), file=sys.stderr)
        return 1
    print('PASS: dependency sources, integrity, pinned Actions and requested binary/credential checks')
    return 0

if __name__ == '__main__':
    sys.exit(main())
