"""Bounded, offline extraction for account import. Never execute document content."""
from __future__ import annotations

import io
import re
import zipfile
from pathlib import PurePosixPath
from xml.etree import ElementTree as ET

MAX_UPLOAD_BYTES = 2_000_000
MAX_XML_BYTES = 8 * 1024 * 1024
MAX_ZIP_MEMBERS = 1024
class _ImportError(ValueError):
    pass


W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'


def _paragraph(node: ET.Element) -> str:
    pieces = []
    for part in node.iter():
        if part.tag == W + 't':
            pieces.append(part.text or '')
        elif part.tag in (W + 'br', W + 'cr'):
            pieces.append('\n')
        elif part.tag == W + 'tab':
            pieces.append('\t')
    return ''.join(pieces)


def _document_text(raw: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            members = archive.infolist()
            if len(members) > MAX_ZIP_MEMBERS:
                raise _ImportError('DOCX 压缩包条目过多')
            if sum(item.file_size for item in members) > MAX_XML_BYTES:
                raise _ImportError('DOCX 解压内容超过 8 MB')
            if any(item.flag_bits & 1 or item.file_size > max(1, item.compress_size) * 1000
                   for item in members):
                raise _ImportError('DOCX 压缩包不安全或不支持加密')
            matches = [item for item in members if item.filename == 'word/document.xml']
            if len(matches) != 1:
                raise _ImportError('DOCX 缺少唯一正文文件')
            with archive.open(matches[0]) as stream:
                xml = stream.read(MAX_XML_BYTES + 1)
            if len(xml) > MAX_XML_BYTES:
                raise _ImportError('DOCX 正文超过 8 MB')
        # Removing NULs also catches declarations encoded as UTF-16/UTF-32.
        if re.search(br'<!\s*(?:DOCTYPE|ENTITY)\b', xml.replace(b'\x00', b''), re.I):
            raise _ImportError('DOCX 不允许 DTD 或实体声明')
        root = ET.fromstring(xml)
        if root.tag != W + 'document':
            raise _ImportError('DOCX 正文结构不正确')
        body = root.find(W + 'body')
        if body is None:
            raise _ImportError('DOCX 正文结构不正确')
        lines = []
        pending = list(reversed(list(body)))
        while pending:
            node = pending.pop()
            if node.tag == W + 'p':
                value = _paragraph(node)
                if value.strip():
                    lines.append(value)
            elif node.tag == W + 'tbl':
                for row in node.findall(W + 'tr'):
                    cells = []
                    for cell in row.findall(W + 'tc'):
                        values = [_paragraph(p) for p in cell.iter(W + 'p')]
                        cells.append('\n'.join(value for value in values if value.strip()))
                    value = '\t'.join(cells)
                    if value.strip():
                        lines.append(value)
            else:
                pending.extend(reversed(list(node)))
        return '\n'.join(lines)
    except _ImportError:
        raise
    except Exception:
        # ZIP/XML exceptions may contain names or fragments of uploaded data.
        raise _ImportError('DOCX 文件损坏或格式不受支持') from None


def _decode_text(raw: bytes) -> str:
    if raw.startswith((b'\xff\xfe', b'\xfe\xff')):
        encodings = ('utf-16',)
    elif raw.startswith(b'\xef\xbb\xbf'):
        encodings = ('utf-8-sig',)
    elif b'\x00' in raw:
        # BOM-less UTF-16: ASCII delimiters normally reveal byte order.
        encodings = ('utf-16-le', 'utf-16-be') if raw[1:2] == b'\x00' else ('utf-16-be', 'utf-16-le')
    else:
        encodings = ('utf-8-sig', 'gb18030')
    for encoding in encodings:
        try:
            text = raw.decode(encoding)
            if '\x00' in text:
                continue
            return text
        except UnicodeError:
            continue
    raise ValueError('文本编码不受支持，请另存为 UTF-8')


def extract_import_text(filename: str, raw: bytes) -> str:
    """Extract .docx/.txt/.csv/.json as text for store.parse_accounts.

    All validation errors are static messages, with no uploaded data included.
    """
    if not isinstance(raw, bytes):
        raise ValueError('导入文件内容类型不正确')
    if len(raw) > MAX_UPLOAD_BYTES:
        raise ValueError('单次导入文件不能超过 2 MB')
    if not isinstance(filename, str):
        raise ValueError('导入文件名不正确')
    suffix = PurePosixPath(filename.replace('\\', '/')).suffix.lower()
    if suffix not in ('.docx', '.txt', '.csv', '.json'):
        raise ValueError('仅支持 DOCX、TXT、CSV、JSON 文件')
    return _document_text(raw) if suffix == '.docx' else _decode_text(raw)
