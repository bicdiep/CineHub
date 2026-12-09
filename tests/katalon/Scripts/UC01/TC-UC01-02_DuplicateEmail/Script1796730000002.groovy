import static com.kms.katalon.core.testobject.ObjectRepository.findTestObject
import com.kms.katalon.core.webui.keyword.WebUiBuiltInKeywords as WebUI
import cinehub.RegisterChecks as Register

Register.preflight()
Map original = Register.fixture()
try {
    Register.open()
    // This case creates its own existing account through the UI, independent of TC-UC01-01.
    Register.submit(original)
    Register.registered()
    Register.registerPage()
    Map duplicate = Register.fixture()
    duplicate.email = original.email
    Register.submit(duplicate)
    WebUI.verifyEqual(Register.text('alert_error'), 'Email đã được đăng ký.')
    Register.waitPath('/register')
    Register.anonymous()
    Register.evidence('TC-UC01-02-duplicate-rejected')
    // A rejected duplicate must not replace the existing account's password or role.
    Register.login(original)
    Register.assertCustomer()
    Register.evidence('TC-UC01-02-original-account-retained')
} finally {
    Register.close()
}
