"""Short bulk queue-state writes retain secret blobs and ignore unrelated IDs."""
from pathlib import Path
import tempfile
import unittest

from store import AccountStore
from test_queue_repair import Cipher


class BulkStatusTests(unittest.TestCase):
    def test_85_row_prepare_and_cancel_use_single_public_state_transaction(self):
        with tempfile.TemporaryDirectory() as temp:
            store = AccountStore(Path(temp) / 'test.db', Cipher())
            store.import_accounts([{'email': f'synthetic-{i}@example.test', 'password': 'FAKE', 'totp_secret': ''} for i in range(85)])
            rows = store.list_accounts()
            ids = [row['id'] for row in rows]
            with store.connect() as db:
                before = db.execute('SELECT id,private FROM accounts ORDER BY id').fetchall()
            store.update_status_many(ids, 'pending', '已加入本次授权队列')
            store.update_status_many(ids[:78], 'cancelled', '已停止，未发起登录', error_code='cancelled')
            after = store.list_accounts()
            self.assertEqual(sum(row['status'] == 'cancelled' for row in after), 78)
            self.assertEqual(sum(row['status'] == 'pending' for row in after), 7)
            with store.connect() as db:
                self.assertEqual([tuple(row) for row in before], [tuple(row) for row in db.execute('SELECT id,private FROM accounts ORDER BY id')])
            for invalid in (None, ['missing'] * 501, [1]):
                with self.assertRaises(ValueError):
                    store.update_status_many(invalid, 'cancelled', 'invalid')


if __name__ == '__main__':
    unittest.main()
