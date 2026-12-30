import io
import json
import pathlib
import unittest
from unittest.mock import Mock, patch
from types import SimpleNamespace as NS
import shared_sap_lease as lease
import settlement_koc4_parallel as selection

class LeaseTests(unittest.TestCase):
    def setUp(self):
        self.output=io.StringIO()
        self.primary=NS(Id="/app/con[0]/ses[3]")
        self.connection=NS()
        self.acquire=Mock(return_value=(NS(),self.connection,self.primary,True))
        self.close=Mock(return_value=True)
        self.inventory=Mock(return_value={self.primary.Id:self.primary})
    def serve(self):
        code=lease.serve(pathlib.Path("fixture"),source=io.StringIO(""),output=self.output,
                          acquire=self.acquire,close=self.close,inventory=self.inventory)
        return code,[json.loads(x) for x in self.output.getvalue().splitlines()]
    def test_release_owned_only_after_eof(self):
        code,rows=self.serve()
        self.assertEqual(code,0)
        self.assertEqual(rows,[{"state":"SAP_SESSION_READY","sessionId":self.primary.Id},{"state":"SAP_SESSION_RELEASED"}])
        self.acquire.assert_called_once_with(pathlib.Path("fixture"),wait_seconds=0,creation_timeout=25,shared_wait=True)
        self.close.assert_called_once_with(self.connection,self.primary,home_only=True)
    def test_original_home_is_not_closed(self):
        self.acquire.return_value=(NS(),self.connection,self.primary,False)
        self.assertEqual(self.serve()[0],0)
        self.close.assert_not_called()
    def test_busy_modal_or_capacity_no_claim(self):
        for error in ("SESSION_NOT_READY","SAP_CREATE_SESSION_REJECTED","SAP_NEW_SESSION_WAIT","SAP_CONNECTION_AMBIGUOUS"):
            self.output=io.StringIO();self.acquire.side_effect=RuntimeError(error)
            code,rows=self.serve()
            self.assertEqual(code,75)
            self.assertEqual(rows,[{"state":"SAP_SESSION_UNAVAILABLE","reason":error}])
            self.close.assert_not_called()
    def test_creation_uncertain_blocks_future_jobs(self):
        self.acquire.side_effect=RuntimeError("SAP_NEW_SESSION_AMBIGUOUS")
        self.assertEqual(self.serve(),(75,[{"state":"SAP_SESSION_CLEANUP_PENDING","reason":"SAP_NEW_SESSION_AMBIGUOUS"}]))
    def test_unrecognized_id_never_handed_out(self):
        self.primary.Id="some_other_object"
        code,rows=self.serve()
        self.assertEqual(code,75)
        self.assertNotIn("SAP_SESSION_READY",[row["state"] for row in rows])
    def test_unsafe_cleanup_not_marked_released(self):
        self.close.return_value=False
        code,rows=self.serve()
        self.assertEqual(rows[-1],{"state":"SAP_SESSION_CLEANUP_PENDING"})
    def test_same_proven_selector(self):
        self.assertIs(lease.acquire_settlement_session,selection.acquire_settlement_session)

if __name__=="__main__":
    unittest.main()
