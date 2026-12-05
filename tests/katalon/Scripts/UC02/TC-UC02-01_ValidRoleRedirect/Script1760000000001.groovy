import static com.kms.katalon.core.testobject.ObjectRepository.findTestObject
import com.kms.katalon.core.webui.keyword.WebUiBuiltInKeywords as WebUI
import cinehub.LoginChecks as Login

Login.preflight()
// All three role variants are required; missing accounts are not silently skipped.
def roles = [
    [prefix: 'customer', role: 'CUSTOMER', path: '/'],
    [prefix: 'admin', role: 'ADMIN', path: '/admin'],
    [prefix: 'distributor', role: 'DISTRIBUTOR', path: '/distributor']
]
roles.each { entry ->
    String email = Login.required(entry.prefix + 'Email')
    String password = Login.required(entry.prefix + 'Password')
    try {
        Login.openLogin()
        Login.submit(email, password)
        Login.waitPath(entry.path)
        Login.assertSession(200, entry.role)
        if (entry.role == 'DISTRIBUTOR') {
            WebUI.verifyEqual(Login.session().distributorStatus, 'ACTIVE')
        }
        WebUI.verifyElementVisible(findTestObject('UC02/button_logout'))
        Login.evidence('TC-UC02-01-' + entry.role)
        WebUI.click(findTestObject('UC02/button_logout'))
        WebUI.waitForElementVisible(findTestObject('UC02/link_login'), Login.TIMEOUT)
        Login.assertSession(401, null)
    } finally {
        Login.close()
    }
}
