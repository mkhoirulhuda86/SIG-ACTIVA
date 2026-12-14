import unittest
from types import SimpleNamespace
from settlement_current_detail import exact_detail_menu, capture_current_detail


class TestCurrentDetail(unittest.TestCase):
    main = '/app/con[0]/ses[0]/wnd[0]'
    def tree(self, text='Detail lists'):
        return {'children':[{'properties':{'Text':text, 'Id':self.main+'/mbar/menu[2]/menu[1]'}}]}

    def test_same_window_and_exact_menu_required(self):
        self.assertEqual(exact_detail_menu(self.tree(), self.main), self.main+'/mbar/menu[2]/menu[1]')
        self.assertIsNone(exact_detail_menu(self.tree('Execute'), self.main))
        self.assertIsNone(exact_detail_menu(self.tree(), self.main.replace('ses[0]','ses[1]')))
        self.assertIsNone(exact_detail_menu({'children':self.tree()['children']*2}, self.main))

    def test_confirmed_result_opens_display_only(self):
        actions = []
        active = SimpleNamespace(Id=self.main.replace('wnd[0]','wnd[1]'))
        main = SimpleNamespace(Id=self.main, Text='Actual Settlement: Orders Basic list')
        menu = SimpleNamespace(Type='GuiMenu', Text='Detail lists', Select=lambda:actions.append('display'))
        session = SimpleNamespace(Busy=False, ActiveWindow=active, GetObjectTree=lambda *_:'{"children":[]}')
        sap = SimpleNamespace(s=session, f=lambda k:main if k=='wnd[0]' else menu, check=lambda *args:SimpleNamespace(Program='SAPLOBJ1_PROCESSING_LOG',Transaction='KO8G'))
        self.assertEqual(capture_current_detail(sap, self.tree()), {'transaction':'KO8G','window':'wnd[1]','program':'SAPLOBJ1_PROCESSING_LOG','grids':[]})
        self.assertEqual(actions, ['display'])
        main.Text='Actual Settlement: Orders'
        self.assertIsNone(capture_current_detail(sap, self.tree()))
        self.assertEqual(actions, ['display'])


    def test_structural_capture_never_reads_cells_or_emits_raw_labels(self):
        import json
        active = SimpleNamespace(Id=self.main.replace('wnd[0]','wnd[1]'),Text='private title 1,234')
        good=active.Id+'/usr/cntlGRID1/shellcont/shell'
        bad=active.Id+'/usr/free form 123'
        disguised=active.Id+'/usr/cntlORDER000012345678/shellcont/shell'
        props=lambda path: {'properties':{'Type':'GuiShell','Id':path,'Text':'private 12345'}}
        def get_tree(ident,fields):
            self.assertEqual(fields,['Id','Type'])
            return json.dumps({'children':[props(good),props(bad),props(disguised)]})
        session=SimpleNamespace(Busy=False,ActiveWindow=active,GetObjectTree=get_tree)
        def doc_title(col):
            return {'AUFNR':'Sender order','BELNR':'Private 999','OTHER':'ORDER'}[col]
        grid=SimpleNamespace(Type='GuiShell',SubType='GridView',ColumnOrder=['AUFNR','BELNR','999999','BELNR1234567890','OTHER'],
                             GetDisplayedColumnTitle=doc_title,GetCellValue=lambda *_:self.fail('cell read'))
        sap=SimpleNamespace(s=session,f=lambda path:grid if path==good else self.fail(path),
                            check=lambda count:SimpleNamespace(Transaction='KO8G',Program='SAPL_FIXTURE',ScreenNumber=310))
        result=capture_current_detail(sap,{},active)
        self.assertEqual(result,{'transaction':'KO8G','program':'SAPL_FIXTURE','screen':'310',
                                 'window':'wnd[1]','grids':[{'path':'usr/cntlGRID1/shellcont/shell',
                                  'columns':[{'column':'AUFNR','label':'Sender order'},
                                             {'column':'BELNR'},{'column':'OTHER','label':'Order'}]}]})
