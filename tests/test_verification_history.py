import unittest
from verification_history import previous_verification
class Store:
    def __init__(self, messages):self.messages=messages
    def events(self, *args, **kwargs):return [{'at':'2026-12-23T03:35:43+00:00','message':m} for m in self.messages]
class HistoryTests(unittest.TestCase):
    def account(self, **kwargs):return dict(email='case@example.com',status='cancelled',error_code='cancelled',**kwargs)
    def test_preserves_previous_evidence_without_current_claim(self):
        account=self.account();before=account.copy()
        value=previous_verification(account,Store(['需要人工输入邮箱验证码，请选择显示所选授权窗口。','开始授权','已停止']))
        self.assertEqual(value['source'],'previous_attempt');self.assertEqual(value['code'],'email_otp_required');self.assertEqual(account,before)
    def test_no_inference_from_timeout(self):self.assertIsNone(previous_verification(self.account(),Store(['超时','授权已取消'])))
    def test_correction_invalidates_history(self):self.assertIsNone(previous_verification(self.account(),Store(['当前需要邮箱验证码','账号资料已修正','已停止'])))
    def test_success_invalidates_history(self):self.assertIsNone(previous_verification(self.account(),Store(['当前需要邮箱验证码','授权成功，可显式导出 JSON','已停止'])))
    def test_success_and_active_never_show_old_history(self):
        for status in ['success','running','pending','needs_manual']:
            a=self.account();a['status']=status;self.assertIsNone(previous_verification(a,Store(['当前需要邮箱验证码'])))
    def test_other_hard_error_not_overridden(self):
        a=self.account();a['error_code']='invalid_password';self.assertIsNone(previous_verification(a,Store(['当前需要邮箱验证码'])))
if __name__=='__main__':unittest.main()
