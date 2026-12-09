import static com.kms.katalon.core.testobject.ObjectRepository.findTestObject
import com.kms.katalon.core.webui.keyword.WebUiBuiltInKeywords as WebUI
import cinehub.LoginChecks as Login

Login.preflight()
def variants = [
    [name: 'both-empty', email: '', password: '', requiredFields: ['email', 'password']],
    [name: 'email-empty', email: '', password: 'NotARealSecret!42', requiredFields: ['email']],
    [name: 'password-empty', email: 'validation-only@example.invalid', password: '', requiredFields: ['password']]
]
variants.each { variant ->
    try {
        Login.openLogin()
        Login.submit(variant.email, variant.password)
        variant.requiredFields.each { field -> Login.assertRequired(field) }
        Login.assertAnonymousLoginPage()
        WebUI.verifyElementNotPresent(findTestObject('UC02/alert_credentials'), 1)
        Login.evidence('TC-UC02-03-' + variant.name)
    } finally {
        Login.close()
    }
}
