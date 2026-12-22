import json
import base64
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from settlement_actual_adapter import (
    Hold, choose_posting_scope, digest_for, run, run_test_pass, summary, explicit_gl_accounts, read_gl_long_text, decode_gl_reader_result,
    user_area_message_rows, read_classic_messages, return_test_selection,
)


def lbl(x, y, text, icon="", tooltip=""):
    return {"Id":f"/app/con[0]/ses[0]/wnd[1]/usr/lbl[{x},{y}]","Type":"GuiLabel",
            "Text":text,"IconName":icon,"Tooltip":tooltip}


def modal(sender="000001234567", leading_error=False):
    rows=[lbl(1,1,"Typ"),lbl(5,1,"Message text"),
          lbl(1,3,"","S_LEDG","Information"),lbl(5,3,"Sender: ORD "+sender+" example"),
          lbl(1,4,"","S_LEDR","Error"),lbl(5,4,"example allocation error")]
    return rows[0:2]+rows[4:] if leading_error else rows


class SelectiveSettlementTests(unittest.TestCase):
    def test_modal_explicit_sender_and_error_counter(self):
        self.assertEqual(user_area_message_rows(modal(),{1234567},expected_errors=1,expected_terminations=0),
                         [{"order":"000001234567","message":"example allocation error"}])
        for tree,scope,count,termination in [
            (modal(),{123},1,0),(modal(leading_error=True),{1234567},1,0),
            (modal(),{1234567},2,0),(modal(),{1234567},1,1),
        ]:
            with self.subTest(scope=scope,count=count,termination=termination):
                with self.assertRaises(Hold):
                    user_area_message_rows(tree,scope,expected_errors=count,expected_terminations=termination)

    def test_refuses_preexisting_posting_grant(self):
        sap=Mock()
        with TemporaryDirectory() as d:
            work=Path(d)
            (work/"posting-permit.json").write_text("{}")
            with self.assertRaisesRegex(Hold,"KO8G_TEST_STARTED_AFTER_POSTING_GRANT"):
                run_test_pass(sap,work,["123"],"example",1)
        sap.main.assert_not_called()

    def test_verified_zero_error_message_dialog_does_not_require_an_error_row(self):
        sap=Mock()
        sap.check.return_value=Mock(Program="SAPMSSY0",ScreenNumber=120)
        sap.f.side_effect={
            "wnd[1]":Mock(Text="Settlement: Display messages"),
            "wnd[1]/tbar[0]/btn[17]":Mock(IconName="S_LEDR",Text="0"),
            "wnd[1]/tbar[0]/btn[16]":Mock(IconName="N_CRIT",Text="0"),
        }.__getitem__
        with TemporaryDirectory() as d, patch("settlement_actual_adapter.status_snapshot",return_value=[]):
            self.assertEqual(read_classic_messages(sap,Path(d),"test-messages.private.json",{123}),[])
        # Zero observed rows is not enough if SAP reports red messages or termination.
        for messages,termination in [(1,0),(0,1)]:
            sap.f.side_effect={
                "wnd[1]":Mock(Text="Settlement: Display messages"),
                "wnd[1]/tbar[0]/btn[17]":Mock(IconName="S_LEDR",Text=str(messages)),
                "wnd[1]/tbar[0]/btn[16]":Mock(IconName="N_CRIT",Text=str(termination)),
            }.__getitem__
            with TemporaryDirectory() as d, patch("settlement_actual_adapter.status_snapshot",return_value=[]):
                with self.assertRaises(Hold):
                    read_classic_messages(sap,Path(d),"test-messages.private.json",{123})

    def _test_sap(self,windows=1,program="SAPLOBJ1_PROCESSING_LOG"):
        sap=Mock()
        sap.s.Children.Count=windows
        sap.s.Busy=False
        sap.check.return_value=Mock(Program=program)
        execute=Mock(Tooltip="Execute")
        sap.f.side_effect={
            "wnd[0]/usr/chkLKO74-LIST":Mock(Selected=True),
            "wnd[0]/tbar[1]/btn[8]":execute,
            "wnd[0]":Mock(Text="Settlement: Basic list"),
        }.__getitem__
        return sap,execute

    def test_zero_explicit_modal_passes_and_no_posting_is_triggered(self):
        sap,execute=self._test_sap(windows=2)
        with TemporaryDirectory() as d, patch("settlement_actual_adapter.read_classic_messages",return_value=[]), \
             patch("settlement_actual_adapter.return_test_selection") as back:
            work=Path(d)
            self.assertEqual(run_test_pass(sap,work,["123"],"manifest",1),[])
            execute.Press.assert_called_once()
            back.assert_called_once_with(sap,modal_error_count=0)
            self.assertFalse((work/"posting-ready.json").exists())
            self.assertFalse((work/"posting-permit.json").exists())
            proof=json.loads((work/"ko8g-test-outcome-1.private.json").read_text())
            self.assertEqual(proof,{"source":"MESSAGE_COUNTERS","candidateCount":1,"errorMessages":0,"errorOrders":0})

    def test_basic_list_wording_is_not_a_gate_if_explicit_messages_are_readable(self):
        for errors in ([],[{"order":"123","message":"error"}]):
            sap,execute=self._test_sap()
            with TemporaryDirectory() as d, patch("settlement_actual_adapter.status_snapshot",return_value={"Text":"Basic list result"}), \
                 patch("settlement_actual_adapter.try_open_basic_messages",return_value=True) as open_messages, \
                 patch("settlement_actual_adapter.read_classic_messages",return_value=errors), \
                 patch("settlement_actual_adapter.return_test_selection") as back:
                self.assertEqual(run_test_pass(sap,Path(d),["123"],"manifest",1),errors)
                execute.Press.assert_called_once()
                open_messages.assert_called_once()
                back.assert_called_once_with(sap,modal_error_count=len(errors))

    def test_unknown_or_contradictory_basic_list_remains_held(self):
        cases=[
            ({"Text":"Basic list result"},False,[],"KO8G_TEST_MESSAGE_LIST_UNAVAILABLE"),
            ({"Text":"Processing completed with errors"},True,[],"KO8G_TEST_RESULT_CONFLICT"),
            ([{"Text":"Processing completed with errors"},{"Text":"Processing completed with no errors"}],True,[],"KO8G_TEST_RESULT_CONFLICT"),
        ]
        for tree,opened,errors,reason in cases:
            sap,execute=self._test_sap()
            with TemporaryDirectory() as d, patch("settlement_actual_adapter.status_snapshot",return_value=tree), \
                 patch("settlement_actual_adapter.try_open_basic_messages",return_value=opened), \
                 patch("settlement_actual_adapter.read_classic_messages",return_value=errors), \
                 patch("settlement_actual_adapter.return_test_selection") as back:
                work=Path(d)
                with self.assertRaisesRegex(Hold,reason):
                    run_test_pass(sap,work,["123"],"manifest",1)
                execute.Press.assert_called_once()
                back.assert_not_called()
                self.assertFalse((work/"posting-ready.json").exists())

    def test_statusbar_without_completed_run_stays_held_and_is_logged(self):
        sap,execute=self._test_sap(program="SAPLKO71")
        sap.s.FindById.return_value=Mock(MessageType="S",MessageId="KD",MessageNumber="000",Text="Operation complete")
        with TemporaryDirectory() as d:
            work=Path(d)
            with self.assertRaisesRegex(Hold,"KO8G_TEST_STATUSBAR_OR_SCREEN_UNRECOGNIZED"):
                run_test_pass(sap,work,["123"],"manifest",1)
            self.assertEqual(json.loads((work/"ko8g-test-status-1.private.json").read_text())["type"],"S")
            self.assertFalse((work/"posting-ready.json").exists())
        execute.Press.assert_called_once()

    def test_after_modal_conflicting_basic_result_still_stops(self):
        sap,_=self._test_sap()
        with patch("settlement_actual_adapter.status_snapshot",return_value={"Text":"Processing completed with errors"}):
            with self.assertRaisesRegex(Hold,"KO8G_TEST_RESULT_CONFLICT"):
                return_test_selection(sap,modal_error_count=0)

    def test_excludes_then_requires_new_pass_for_remainder(self):
        sap=Mock()
        request={"company":"7000","period":12,"year":2026,"mode":"ACTUAL_RUN"}
        with TemporaryDirectory() as d:
            work=Path(d)
            (work/"variant-before.private.json").write_text("[]")
            excluded=set()
            with patch("settlement_actual_adapter.verify_saved"), patch(
                "settlement_actual_adapter.run_test_pass",
                side_effect=[[{"order":"3","message":"not settled"}],[]],
            ) as test:
                chosen=choose_posting_scope(sap,work,request,["1","2","3"],Mock(),excluded,{})
            self.assertEqual(chosen,["1","2"])
            self.assertEqual(test.call_args_list[1].args[2],["1","2"])
            self.assertEqual(test.call_args_list[1].args[3],digest_for(request,["1","2"]))
            self.assertEqual(excluded,{3})
            self.assertFalse((work/"posting-ready.json").exists())
            self.assertTrue((work/"test-exclusions-1.private.json").is_file())
        sap.save_orders.assert_called_once()

    def test_all_bad_orders_are_not_replaced_or_posted(self):
        sap=Mock()
        with TemporaryDirectory() as d:
            work=Path(d)
            (work/"variant-before.private.json").write_text("[]")
            excluded=set()
            with patch("settlement_actual_adapter.verify_saved"), patch(
                "settlement_actual_adapter.run_test_pass",return_value=[{"order":"9","message":"error"}],
            ):
                self.assertEqual(choose_posting_scope(sap,work,{"company":"7000"},["9"],Mock(),excluded,{}),[])
            self.assertEqual(excluded,{9})
            self.assertFalse((work/"posting-ready.json").exists())
        sap.save_orders.assert_not_called()


    def test_gl_codes_must_be_explicitly_labelled_in_same_message(self):
        self.assertEqual(explicit_gl_accounts("Cost element 0000412345 is missing; order 876543210"),["0000412345"])
        self.assertEqual(explicit_gl_accounts("Cost element 412345; G/L account 0000412345"),["412345"])
        self.assertEqual(explicit_gl_accounts("Document 412345, amount 122.50, order 876543210"),[])
        self.assertEqual(explicit_gl_accounts("Cost element 412345.89"),[])
        self.assertEqual(explicit_gl_accounts("Complete allocation structure PM"),[])
        row=modal()
        row[-1]["Text"]="G/L account 555551 is not assigned"
        result=user_area_message_rows(row,{1234567},expected_errors=1,expected_terminations=0)
        self.assertEqual(result[0]["glAccounts"],["555551"])

    def test_verified_long_text_enriches_only_the_matching_error_row(self):
        sap=Mock()
        sap.check.return_value=Mock(Program="SAPMSSY0",ScreenNumber=120)
        label=Mock(Text="Complete allocation structure EX")
        icon=Mock(IconName="F_HELP",Tooltip="Long text exists")
        button=Mock(Tooltip="Message Long Text (Ctrl+Shift+F6)")
        sap.f.side_effect={"wnd[1]":Mock(Text="Settlement: Display messages"),
            "wnd[1]/usr/lbl[5,4]":label,"wnd[1]/usr/lbl[76,4]":icon,
            "wnd[1]/tbar[0]/btn[42]":button}.__getitem__
        rows=[{"order":"123","message":"Complete allocation structure EX","_longTextRow":4}]
        with patch("settlement_actual_adapter.sap_gui_pid",return_value=9), patch(
            "settlement_actual_adapter.assistant_read",side_effect=[
                {"windows":0},
                {"closed":True,"found":True,"text":[
                    "Complete allocation structure EX", "Cost element 50000001 cannot be assigned.",
                ]},
            ],
        ):
            read_gl_long_text(sap,rows)
        self.assertEqual(rows[0]["glAccounts"],["50000001"])
        label.SetFocus.assert_called_once()
        button.Press.assert_called_once()

    def test_long_text_response_tolerates_console_output_but_not_duplicate_frames(self):
        blob=base64.b64encode(json.dumps({"found":True,"closed":True,"text":["dummy"]}).encode()).decode()
        frame="SIG_GL_RESULT:"+blob+"\n"
        self.assertEqual(decode_gl_reader_result("terminal noise\n"+frame),{"found":True,"closed":True,"text":["dummy"]})
        with self.assertRaises(Hold):
            decode_gl_reader_result(frame+frame)
        with self.assertRaises(Hold):
            decode_gl_reader_result("no data")

    def test_missing_gl_stays_absent_and_phase_known(self):
        result=summary(3,1,{1},{2},test_gl={1:{412345:"0000412345"}})
        self.assertEqual(result["errorAccounts"],[{"order":"000000000001","phase":"TEST_RUN","glAccounts":["0000412345"]}])
        self.assertNotIn("errorAccounts",summary(3,1,{1},{2}))

    def test_summary_does_not_infer_posted_orders(self):
        self.assertEqual(summary(78,None,{10},{11}),{
            "candidateCount":78,"successfulCount":None,"skippedTestOrders":["000000000010"],
            "failedPostingOrders":["000000000011"],"unresolvedCount":None})
        self.assertEqual(summary(78,76,{10},{11})["unresolvedCount"],0)
        self.assertEqual(summary(78,75,{10},{11})["unresolvedCount"],1)
        with self.assertRaises(Hold):
            summary(1,1,{10},{11})

    def test_actual_worker_grant_bound_to_subset_not_initial_file(self):
        job_id="10000000-0000-0000-0000-000000000001"
        req={"id":job_id,"mode":"ACTUAL_RUN","company":"7000","year":2026,"period":12}
        scope={k:v for k,v in req.items() if k!="id"}
        with TemporaryDirectory() as d:
            root=Path(d); work=root/"job"
            request=root/"request.json"; request.write_text(json.dumps(req))
            profile=root/"profile.json"; profile.write_text("{}")
            config=root/"config.json"
            config.write_text(json.dumps({"allowActualRun":True,"actualCompanies":["7000"],"sapProfile":str(profile)}))
            args=Mock(request=request,config=config,work=work)
            def pick(sap, path, scope, initial, trace, excluded,test_gl):
                self.assertFalse((path/"posting-ready.json").exists())
                excluded.add(33)
                return ["11","22"]
            def permit(path, id, manifest):
                r=json.loads((path/"posting-ready.json").read_text(encoding="utf-8"))
                self.assertEqual(r,{"id":job_id,"manifest":digest_for(scope,["11","22"]),"orderCount":2})
                self.assertNotEqual(manifest,digest_for(scope,["11","22","33"]))
            def post(sap, path, id, manifest, count, out, *, eligible_orders):
                self.assertEqual(eligible_orders,["11","22"])
                out["processedOrders"]=2
                return "ACTUAL_COMPLETED"
            with patch("settlement_actual_adapter.Sap"), \
                 patch("settlement_actual_adapter.extract_parallel",return_value=["11","22","33"]), \
                 patch("settlement_actual_adapter.choose_posting_scope",side_effect=pick), \
                 patch("settlement_actual_adapter.read_permit",side_effect=permit) as check, \
                 patch("settlement_actual_adapter.execute_once",side_effect=post) as fire, \
                 patch("settlement_actual_adapter.read",wraps=lambda path: [] if path.name=="variant-before.private.json" else json.loads(path.read_text())), \
                 patch("settlement_actual_adapter.verify_saved"):
                self.assertEqual(run(args),0)
                check.assert_called_once()
                fire.assert_called_once()
            result=json.loads((work/"result.json").read_text(encoding="utf-8"))
            self.assertEqual(result["orders"],2)
            self.assertEqual(result["orderSummary"],summary(3,2,{33}))


if __name__=="__main__":
    unittest.main()
