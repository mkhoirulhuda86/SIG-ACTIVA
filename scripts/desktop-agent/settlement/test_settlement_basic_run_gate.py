import json
import base64
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from settlement_actual_adapter import (
    Hold, choose_posting_scope, digest_for, run, run_test_pass, summary, explicit_gl_accounts, read_gl_long_text, decode_gl_reader_result,
    user_area_message_rows, try_open_basic_messages, alv_message_rows, alv_error_records, read_settlement_messages, read_alv_long_text,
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

    def test_basic_list_prefers_verified_messages_toolbar_over_equivalent_menu(self):
        # Sanitized structural fixture captured from the 7000 error Basic List.
        root="/app/con[0]/ses[0]/wnd[0]"
        tree=[{"Id":root+"/mbar/menu[2]/menu[9]","Type":"GuiMenu","Text":"Messages"},
              {"Id":root+"/tbar[1]/btn[41]","Type":"GuiButton","IconName":"FEHLER",
               "Tooltip":"Messages   (Ctrl+Shift+F5)"}]
        sap=Mock()
        sap.s.Busy=False
        sap.s.Children.Count=2
        button=Mock(Type="GuiButton",IconName="FEHLER",Tooltip="Messages   (Ctrl+Shift+F5)")
        sap.f.return_value=button
        self.assertTrue(try_open_basic_messages(sap,tree))
        sap.f.assert_called_once_with("wnd[0]/tbar[1]/btn[41]")
        button.Press.assert_called_once()
        button.Select.assert_not_called()

    def test_toolbar_fallback_does_not_choose_unverified_duplicate(self):
        root="/app/con[0]/ses[0]/wnd[0]"
        tree=[{"Id":root+"/mbar/menu[2]/menu[9]","Type":"GuiMenu","Text":"Messages"},
              {"Id":root+"/tbar[1]/btn[41]","Type":"GuiButton","IconName":"OTHER","Tooltip":"Messages"}]
        sap=Mock()
        self.assertFalse(try_open_basic_messages(sap,tree))
        sap.f.assert_not_called()

    def test_readable_error_basic_list_uses_verified_toolbar_then_attributed_errors(self):
        root="/app/con[0]/ses[0]/wnd[0]"
        tree=[{"Id":root+"/mbar/menu[2]/menu[9]","Type":"GuiMenu","Text":"Messages"},
              {"Id":root+"/tbar[1]/btn[41]","Type":"GuiButton","IconName":"FEHLER",
               "Tooltip":"Messages   (Ctrl+Shift+F5)"},
              {"Id":root+"/usr/cntlOBJ_LOG_CONTAINER/shellcont/shell/shellcont[2]/shell",
               "Type":"GuiShell","Text":"Processing completed with errors"}]
        sap=Mock()
        sap.s.Busy=False
        sap.s.Children.Count=1
        sap.check.return_value=Mock(Program="SAPLOBJ1_PROCESSING_LOG")
        execute=Mock(Tooltip="Execute")
        button=Mock(Type="GuiButton",IconName="FEHLER",Tooltip="Messages   (Ctrl+Shift+F5)")
        button.Press.side_effect=lambda:setattr(sap.s.Children,"Count",2)
        sap.f.side_effect={"wnd[0]/usr/chkLKO74-LIST":Mock(Selected=True),
            "wnd[0]/tbar[1]/btn[8]":execute,"wnd[0]":Mock(Text="Actual Settlement: Orders Basic list"),
            "wnd[0]/tbar[1]/btn[41]":button}.__getitem__
        records=[{"order":"123","message":"example allocation error"}]
        with TemporaryDirectory() as d, patch("settlement_actual_adapter.status_snapshot",return_value=tree), \
             patch("settlement_actual_adapter.read_settlement_messages",return_value=records) as read, \
             patch("settlement_actual_adapter.return_test_selection"):
            work=Path(d)
            self.assertEqual(run_test_pass(sap,work,["123"],"manifest",1),records)
            execute.Press.assert_called_once()
            button.Press.assert_called_once()
            read.assert_called_once_with(sap,work,"ko8g-test-messages-1.private.json",{123})
            self.assertFalse((work/"posting-ready.json").exists())

    def _alv(self):
        # Sanitized rows and technical columns verified in the real 7000 SAP dialog.
        return [
            {"type":r"@5B\QInformation@","message":"Sender: ORD 000000000123 example","longText":r"@5F\QNo long text exists@"},
            {"type":r"@5C\QError@","message":"Complete allocation structure PM","longText":r"@35\QLong text exists@"},
        ]

    def test_alv_scope_and_full_paging(self):
        rows=self._alv()+[
            {"type":r"@5B\QInformation@","message":"Sender: ORD 000000000321 example","longText":r"@5F\QNo long text exists@"},
            {"type":r"@5C\QError@","message":"Cost element 68180002 is not assigned","longText":r"@5F\QNo long text exists@"},
        ]
        class Grid:
            VisibleRowCount=2
            FirstVisibleRow=0
            RowCount=len(rows)
            def GetCellValue(self,row,col):
                if not self.FirstVisibleRow<=row<self.FirstVisibleRow+self.VisibleRowCount:
                    return ""
                return rows[row][{"%_ICON":"type","T_MSG":"message","%_ICON_LNG":"longText"}[col]]
        extracted=alv_message_rows(Grid())
        self.assertEqual(extracted,rows)
        errors=alv_error_records(extracted,{123,321})
        self.assertEqual([(r["order"],r["_alvRow"]) for r in errors],[("000000000123",1),("000000000321",3)])
        self.assertEqual(errors[1]["glAccounts"],["68180002"])
        with self.assertRaises(Hold):alv_error_records(extracted,{123})
        with self.assertRaises(Hold):alv_error_records(rows[1:],{123,321})
        with self.assertRaises(Hold):alv_error_records([{**rows[0],"type":r"@5D\QTermination@"}],{123})
        with self.assertRaises(Hold):alv_error_records([{**rows[0],"type":"?"}],{123})

    def test_alv_reader_identifies_exact_dialog_and_persists_complete_rows(self):
        sap=Mock()
        sap.check.return_value=Mock(Program="SAPLSBAL_DISPLAY",ScreenNumber=200)
        sap.f.return_value=Mock(Text="Messages: Display messages")
        rows=self._alv()
        with TemporaryDirectory() as d, patch("settlement_actual_adapter.alv_grid"), \
             patch("settlement_actual_adapter.alv_message_rows",return_value=rows), \
             patch("settlement_actual_adapter.read_alv_long_text",side_effect=lambda _s,_r,records:records[0].update(glAccounts=["68180002"])):
            work=Path(d)
            records=read_settlement_messages(sap,work,"messages.private.json",{123})
            self.assertEqual(records,[{"order":"000000000123","message":"Complete allocation structure PM","glAccounts":["68180002"]}])
            evidence=json.loads((work/"messages.private.json").read_text())
            self.assertEqual(evidence["rowCount"],2)
            self.assertEqual(evidence["layout"],"SAPLSBAL_DISPLAY_ALV")

    def test_alv_long_text_uses_exact_icon_cell_and_verified_heading(self):
        rows=self._alv()
        records=alv_error_records(rows,{123})
        class Grid:
            RowCount=2
            VisibleRowCount=2
            FirstVisibleRow=0
            CurrentCellRow=-1
            CurrentCellColumn=""
            DoubleClickCurrentCell=Mock()
            def GetCellValue(self,row,col):
                return rows[row][{"%_ICON":"type","T_MSG":"message","%_ICON_LNG":"longText"}[col]]
            def SetCurrentCell(self,row,col):
                self.CurrentCellRow=row;self.CurrentCellColumn=col
        grid=Grid()
        with patch("settlement_actual_adapter.alv_grid",return_value=grid), \
             patch("settlement_actual_adapter.sap_gui_pid",return_value=9), \
             patch("settlement_actual_adapter.assistant_read",side_effect=[
                {"windows":0},{"closed":True,"found":True,"text":["Complete allocation structure PM","Cost element 68180002"]}]), \
             patch("settlement_actual_adapter.time.sleep"):
            read_alv_long_text(Mock(),rows,records)
        self.assertEqual(records[0]["glAccounts"],["68180002"])
        self.assertEqual((grid.CurrentCellRow,grid.CurrentCellColumn),(1,"%_ICON_LNG"))
        grid.DoubleClickCurrentCell.assert_called_once()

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
            with patch("settlement_actual_adapter.acquire_settlement_session",return_value=(object(),object(),object(),False)), \
                 patch("settlement_actual_adapter.Sap"), \
                 patch("settlement_actual_adapter.sessions",return_value={}), \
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
