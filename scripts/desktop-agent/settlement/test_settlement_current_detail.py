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
        sap = SimpleNamespace(s=session, f=lambda k:main if k=='wnd[0]' else menu, check=lambda:SimpleNamespace(Program='SAPLOBJ1_PROCESSING_LOG'))
        self.assertEqual(capture_current_detail(sap, self.tree()), {'tree':{'children':[]},'grids':[]})
        self.assertEqual(actions, ['display'])
        main.Text='Actual Settlement: Orders'
        self.assertIsNone(capture_current_detail(sap, self.tree()))
        self.assertEqual(actions, ['display'])
