import static com.kms.katalon.core.testobject.ObjectRepository.findTestObject
import com.kms.katalon.core.webui.keyword.WebUiBuiltInKeywords as WebUI
import cinehub.RegisterChecks as Register

Register.preflight()
Map data = Register.fixture()
data.confirmPassword = data.password + 'different'
try {
    Register.open()
    Register.submit(data)
    WebUI.verifyElementAttributeValue(findTestObject('UC01/input_confirmPassword'), 'aria-invalid', 'true', Register.TIMEOUT)
    WebUI.verifyEqual(Register.text('error_confirmPassword'), 'Mật khẩu xác nhận không khớp.')
    Register.waitPath('/register')
    Register.anonymous()
    Register.evidence('TC-UC01-03-mismatch-rejected')
    // Prove that the rejected attempt did not create usable login credentials.
    Register.login(data)
    WebUI.verifyEqual(Register.text('alert_error'), 'Email hoặc mật khẩu không đúng.')
    Register.waitPath('/login')
    Register.anonymous()
    Register.evidence('TC-UC01-03-no-account-created')
} finally {
    Register.close()
}
