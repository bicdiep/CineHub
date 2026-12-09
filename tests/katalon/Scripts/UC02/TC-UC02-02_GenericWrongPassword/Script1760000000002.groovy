import com.kms.katalon.core.webui.keyword.WebUiBuiltInKeywords as WebUI
import cinehub.LoginChecks as Login

Login.preflight()
String email = Login.required('customerEmail')
String wrongPassword = Login.required('wrongPassword')
WebUI.verifyNotEqual(wrongPassword, Login.required('customerPassword'))
// Prove the fixture is a real valid Customer even when this case runs by itself.
try {
    Login.openLogin()
    Login.submit(email, Login.required('customerPassword'))
    Login.waitPath('/')
    Login.assertSession(200, 'CUSTOMER')
    WebUI.click(findTestObject('UC02/button_logout'))
    WebUI.waitForElementVisible(findTestObject('UC02/link_login'), Login.TIMEOUT)
    Login.assertSession(401, null)
} finally {
    Login.close()
}
String firstMessage
try {
    Login.openLogin()
    Login.submit(email, wrongPassword)
    firstMessage = Login.genericError()
    Login.evidence('TC-UC02-02-wrong-password')
} finally {
    Login.close()
}
// Compare the same generic message against an unknown-email variant.
try {
    Login.openLogin()
    Login.submit('missing-' + UUID.randomUUID() + '@example.invalid', wrongPassword)
    WebUI.verifyEqual(Login.genericError(), firstMessage)
    Login.evidence('TC-UC02-02-unknown-email')
} finally {
    Login.close()
}
import static com.kms.katalon.core.testobject.ObjectRepository.findTestObject
