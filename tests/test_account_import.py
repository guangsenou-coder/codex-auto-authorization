import io
import sys
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import account_import as importer
from store import parse_accounts

NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
SECRET = 'DoNotEcho-Secret!'


def docx(body='', xml=None, extras=None):
    raw = io.BytesIO()
    with zipfile.ZipFile(raw, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('word/document.xml', xml if xml is not None else
                         f'<w:document xmlns:w="{NS}"><w:body>{body}</w:body></w:document>')
        for name, content in (extras or {}).items():
            archive.writestr(name, content)
    return raw.getvalue()


class ImportTests(unittest.TestCase):
    def reject(self, filename, raw):
        with self.assertRaises(ValueError) as caught:
            importer.extract_import_text(filename, raw)
        self.assertNotIn(SECRET, str(caught.exception))

    def test_paragraph_breaks_tabs_and_password_punctuation(self):
        raw = docx('<w:p/><w:p><w:r><w:t>a@example.test---- p,!# ----</w:t>'
                   '<w:br/><w:t>b@example.test</w:t><w:tab/><w:t>pass</w:t>'
                   '<w:cr/><w:t>c@example.test----third</w:t></w:r></w:p>')
        text = importer.extract_import_text('FILE.DOCX', raw)
        self.assertEqual(text, 'a@example.test---- p,!# ----\nb@example.test\tpass\nc@example.test----third')
        accounts, errors = parse_accounts(text)
        self.assertEqual(errors, [])
        self.assertEqual(len(accounts), 3)
        self.assertEqual(accounts[0]['password'], ' p,!# ')

    def test_table_rows(self):
        cells = ''.join(f'<w:tc><w:p><w:r><w:t>{v}</w:t></w:r></w:p></w:tc>'
                        for v in ('a@example.test', 'p,!#', 'JBSWY3DPEHPK3PXP'))
        text = importer.extract_import_text('table.docx', docx('<w:tbl><w:tr>' + cells + '</w:tr></w:tbl>'))
        self.assertEqual(text, 'a@example.test\tp,!#\tJBSWY3DPEHPK3PXP')
        accounts, errors = parse_accounts(text)
        self.assertEqual(errors, [])
        self.assertEqual(accounts[0]['password'], 'p,!#')

    def test_encodings_and_extensions(self):
        text = 'a@example.test----密码!'
        for encoding in ('utf-8', 'utf-8-sig', 'utf-16', 'utf-16-be', 'utf-16-le', 'gb18030'):
            with self.subTest(encoding=encoding):
                self.assertEqual(importer.extract_import_text('file.txt', text.encode(encoding)), text)
        for name, text in [('file.csv', 'email,password\na@example.test,p!'),
                           ('file.json', '[{"email":"a@example.test","password":"p!"}]')]:
            records, errors = parse_accounts(importer.extract_import_text(name, text.encode()))
            self.assertEqual(errors, [])
            self.assertEqual(len(records), 1)

    def test_bad_packages_and_static_errors(self):
        for raw in (SECRET.encode(), docx(xml=SECRET), docx(xml='<wrong/>'),
                    docx(xml=f'<w:document xmlns:w="{NS}"/>')):
            self.reject('x.docx', raw)
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w') as archive:
            archive.writestr(SECRET, SECRET)
        self.reject('x.docx', stream.getvalue())
        self.reject(SECRET + '.exe', b'data')
        self.reject('x.txt', b'\xff\xfe\x01')
        self.reject('x.txt', b'\x81')
        self.reject('x.txt', SECRET)

    def test_dtd_and_entities_all_encodings(self):
        for encoding in ('utf-8', 'utf-16', 'utf-32'):
            xml = ('<!DOCTYPE document [<!ENTITY leak "' + SECRET + '">]>'
                   f'<w:document xmlns:w="{NS}"><w:body><w:p><w:r><w:t>&leak;</w:t>'
                   '</w:r></w:p></w:body></w:document>')
            self.reject('x.docx', docx(xml=xml.encode(encoding)))
        self.reject('x.docx', docx(xml='<!ENTITY leak "' + SECRET + '">'))

    def test_size_zipbomb_members_and_duplicate_document(self):
        self.reject('x.txt', b'x' * (importer.MAX_UPLOAD_BYTES + 1))
        self.reject('x.docx', docx(extras={'bomb': b'x' * (importer.MAX_XML_BYTES + 1)}))
        self.reject('x.docx', docx(extras={'bomb': b'x' * 1000000}))
        with patch.object(importer, 'MAX_ZIP_MEMBERS', 1):
            self.reject('x.docx', docx(extras={'other': b'x'}))
        with patch.object(importer, 'MAX_XML_BYTES', 20):
            self.reject('x.docx', docx())
        import warnings
        stream = io.BytesIO(docx())
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', UserWarning)
            with zipfile.ZipFile(stream, 'a') as archive:
                archive.writestr('word/document.xml', SECRET)
        self.reject('x.docx', stream.getvalue())

    def test_empty_and_never_execute_document_text(self):
        self.assertEqual(importer.extract_import_text('x.docx', docx()), '')
        text = 'Run commands: ' + SECRET
        self.assertEqual(importer.extract_import_text('x.txt', text.encode()), text)


if __name__ == '__main__':
    unittest.main()
