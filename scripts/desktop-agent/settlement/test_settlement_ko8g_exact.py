"""All screen keys and documents here are synthetic, never a production mapping."""
from datetime import date
import hashlib
import json
import sys
from types import SimpleNamespace
import unittest

from settlement_fi_job import evidence_for_job
from settlement_fi_popup import parse_popup_rows
from settlement_ko8g_exact import read_exact_rows, reviewed_layout

MAPPING={
    "kind":"CURRENT_KO8G_SENDER_CO_DOCUMENT","transaction":"KO8G",
    "program":"SAPL_FIXTURE","screen":"100","window":"wnd[0]",
    "title":"Fixture: Exact run detail","grid":"usr/cntlFIXTURE/shellcont/shell",
    "orderColumn":"FIXTURE_SENDER","orderTitle":"Fixture sender order",
    "coColumn":"FIXTURE_CO","coTitle":"Fixture controlling document",
}
ACTIVE=SimpleNamespace(Id="/app/con[0]/ses[0]/wnd[0]",Text=MAPPING["title"])
GRID_ID=ACTIVE.Id+"/"+MAPPING["grid"]
TREE={"children":[{"properties":{"Id":GRID_ID,"Type":"GuiShell"}}]}
CO="0000000101"
OLD_CO="0000000091"
FI=["0001000017","0001000018"]


def mock_sap(order="123", co=CO):
    columns=[MAPPING["orderColumn"],MAPPING["coColumn"]]
    grid=SimpleNamespace(Id=GRID_ID,Type="GuiShell",SubType="GridView",RowCount=1,ColumnOrder=columns,
      GetDisplayedColumnTitle=lambda col: {"FIXTURE_SENDER":MAPPING["orderTitle"],"FIXTURE_CO":MAPPING["coTitle"]}[col],
      GetCellValue=lambda i,col: {"FIXTURE_SENDER":order,"FIXTURE_CO":co}[col])
    return SimpleNamespace(s=SimpleNamespace(Busy=False,ActiveWindow=ACTIVE),f=lambda k:grid,
      check=lambda count: SimpleNamespace(Transaction="KO8G",Program="SAPL_FIXTURE",ScreenNumber=100))


def synthetic_combined(job_id, manifest, company, year, period):
    orders=["123"]
    pins={"jobId":job_id,"manifest":manifest,"company":company,"year":year,"period":period}
    envelope={"mapping":MAPPING,"sha256":hashlib.sha256(json.dumps(MAPPING,sort_keys=True,separators=(",",":")).encode()).hexdigest()}
    reviewed=reviewed_layout({"ko8gReviewedDetail":envelope})
    authored=read_exact_rows(mock_sap(),ACTIVE,TREE,reviewed,orders)
    scope={**pins,"orderIds":orders,"provenance":"EXACT_KO8G_EXECUTION","currentCo":authored}

    class FixtureKOB1:
        def kob1_batch(self, orders, **kw):
            assert orders==("123",)
            # Order and period alone are deliberately ambiguous.
            for c in (OLD_CO,CO):
                yield {"order":orders[0],"coDocument":c,"businessTransaction":"KOAO","postingDate":date(year,period,1)}
        def accounting_documents(self, co_document, orders, **kw):
            assert co_document==CO
            entries=parse_popup_rows([("Controlling document",CO)]+[("Accounting document",doc) for doc in FI],CO)
            return {"coDocument":co_document,**kw,"confirmedOrders":orders,"documents":entries,"complete":True}
        def restore(self):
            pass

    def exact_transport(authority):
        assert set(authority)=={CO} and authority[CO]["orders"]==frozenset({"123"})
        return FixtureKOB1()

    return {"manifest":manifest,"orderIds":orders,"fiEvidence":evidence_for_job(scope,exact_transport)}


class Tests(unittest.TestCase):
    def test_mapping_default_off_and_checksum_mismatch(self):
        self.assertIsNone(reviewed_layout({}))
        with self.assertRaises(ValueError):
            reviewed_layout({"ko8gReviewedDetail":{"mapping":MAPPING,"sha256":"0"*64}})

    def test_wrong_sender_or_wrong_document_fails_closed(self):
        for sender,co in (("456",CO),("123","0000000000"),("123","101")):
            with self.assertRaises(ValueError):
                read_exact_rows(mock_sap(sender,co),ACTIVE,TREE,MAPPING,["123"])

    def test_missing_or_ambiguous_live_grid_fails_closed(self):
        for tree in ({}, {"children":TREE["children"]*2}):
            with self.assertRaises(ValueError):
                read_exact_rows(mock_sap(),ACTIVE,tree,MAPPING,["123"])

    def test_reject_unverified_program(self):
        sap=mock_sap()
        sap.check=lambda _: SimpleNamespace(Transaction="KO8G",Program="SAPL_WRONG",ScreenNumber=100)
        with self.assertRaises(ValueError):
            read_exact_rows(sap,ACTIVE,TREE,MAPPING,["123"])

    def test_cross_layer_payload(self):
        scope={"company":"2000","mode":"ACTUAL_RUN","period":9,"year":2026}
        manifest=hashlib.sha256(json.dumps({"scope":scope,"orders":[123]},sort_keys=True,separators=(",",":")).encode()).hexdigest()
        out=synthetic_combined("00000000-0000-4000-8000-000000000123",manifest,"2000",2026,9)
        self.assertEqual(out["orderIds"],["123"])
        self.assertEqual([r["number"] for r in out["fiEvidence"]["rows"][0]["documents"]],FI)


if __name__=="__main__":
    if len(sys.argv)==6:
        job,manifest,company,year,period=sys.argv[1:]
        print(json.dumps(synthetic_combined(job,manifest,company,int(year),int(period))))
    else:
        unittest.main()
