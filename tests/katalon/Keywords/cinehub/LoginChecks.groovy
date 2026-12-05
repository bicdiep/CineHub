package cinehub

import static com.kms.katalon.core.testobject.ObjectRepository.findTestObject

import com.kms.katalon.core.configuration.RunConfiguration
import com.kms.katalon.core.util.KeywordUtil
import com.kms.katalon.core.webui.driver.DriverFactory
import com.kms.katalon.core.webui.keyword.WebUiBuiltInKeywords as WebUI
import groovy.json.JsonSlurper
import internal.GlobalVariable
import org.openqa.selenium.JavascriptExecutor
import org.openqa.selenium.support.ui.WebDriverWait
import java.time.Duration

/** Shared assertions only; no scenario depends on another scenario's browser or data. */
class LoginChecks {
    static final int TIMEOUT = 15
    static final String BUILD1 = 'c9af18f676216def880517230edc6ae239602d9f'

    static String value(String name) {
        String override = System.getenv('CINEHUB_' + name.replaceAll(/([a-z])([A-Z])/, '$1_$2').toUpperCase())
        def configured = GlobalVariable."${name}"
        return override != null ? override : (configured == null ? '' : configured.toString())
    }

    static String required(String name) {
        String result = value(name)
        if (!result.trim()) {
            KeywordUtil.markFailedAndStop("Missing ${name}: configure the profile or its CINEHUB_* environment variable.")
        }
        return result
    }

    static String baseUrl() {
        String result = required('baseUrl').replaceAll('/+$', '')
        URI uri = new URI(result)
        if (!(uri.scheme in ['http', 'https']) || !uri.host || uri.userInfo ||
            uri.query || uri.fragment || (uri.path && uri.path != '/')) {
            KeywordUtil.markFailedAndStop('baseUrl must be the dedicated QA origin, without credentials, path or query.')
        }
        return result
    }

    static String git(File root, String... args) {
        List<String> command = ['git', '-C', root.absolutePath]
        command.addAll(args as List)
        Process proc = new ProcessBuilder(command).redirectErrorStream(true).start()
        String output = proc.inputStream.getText('UTF-8').trim()
        if (proc.waitFor() != 0) KeywordUtil.markFailedAndStop('Cannot verify AUT Git baseline: ' + output)
        return output
    }

    static void preflight() {
        File root = new File(required('autRoot'))
        WebUI.verifyEqual(git(root, 'rev-parse', 'build-1^{commit}'), BUILD1)
        WebUI.verifyEqual(git(root, 'rev-parse', 'HEAD'), BUILD1)
        WebUI.verifyEqual(git(root, 'status', '--porcelain', '--untracked-files=no'), '')
        WebUI.comment('AUT checkout: build-1 / ' + BUILD1 + '; URL: ' + baseUrl())
        WebUI.comment('Tester: ' + required('tester') + '; run time: ' + java.time.OffsetDateTime.now())
        WebUI.comment('Run the API and frontend from the verified AUT checkout; checkout validation alone cannot attest a remote server.')
    }

    static void openLogin() {
        // Isolated Chrome test sessions must not save the public demo passwords.
        RunConfiguration.setWebDriverPreferencesProperty('args', ['--incognito'])
        WebUI.openBrowser('')
        WebUI.navigateToUrl(baseUrl() + '/login')
        WebUI.waitForElementVisible(findTestObject('UC02/input_email'), TIMEOUT)
        WebUI.verifyElementVisible(findTestObject('UC02/input_email'))
        WebUI.verifyElementVisible(findTestObject('UC02/input_password'))
        WebUI.verifyElementVisible(findTestObject('UC02/button_submit'))
        assertSession(401, null)
        WebUI.comment('Browser: ' + DriverFactory.webDriver.capabilities.browserName +
            ' ' + DriverFactory.webDriver.capabilities.browserVersion)
    }

    static void submit(String email, String password) {
        WebUI.setText(findTestObject('UC02/input_email'), email)
        WebUI.setMaskedText(findTestObject('UC02/input_password'), password)
        WebUI.click(findTestObject('UC02/button_submit'))
    }

    static void waitPath(String path) {
        new WebDriverWait(DriverFactory.webDriver, Duration.ofSeconds(TIMEOUT)).until {
            new URI(DriverFactory.webDriver.currentUrl).path == path
        }
        WebUI.verifyEqual(new URI(WebUI.getUrl()).path, path)
    }

    static Map session() {
        JavascriptExecutor js = (JavascriptExecutor) DriverFactory.webDriver
        String response = js.executeAsyncScript('''
            const done = arguments[arguments.length - 1];
            fetch('/api/v1/auth/me', {credentials: 'include', cache: 'no-store'})
              .then(async r => {
                const body = await r.json();
                done(JSON.stringify({status: r.status, role: body.role,
                  distributorStatus: body.distributorStatus, code: body.error?.code}));
              }).catch(() => done(JSON.stringify({status: 0, code: 'NETWORK_FAILURE'})));
        ''').toString()
        return (Map) new JsonSlurper().parseText(response)
    }

    static void assertSession(int status, String role) {
        Map actual = session()
        WebUI.verifyEqual(actual.status, status)
        if (role != null) WebUI.verifyEqual(actual.role, role)
        else WebUI.verifyEqual(actual.code, 'SESSION_INVALID')
    }

    static void assertAnonymousLoginPage() {
        waitPath('/login')
        assertSession(401, null)
        WebUI.verifyElementNotPresent(findTestObject('UC02/button_logout'), 1)
    }

    static String genericError() {
        WebUI.waitForElementVisible(findTestObject('UC02/alert_credentials'), TIMEOUT)
        String message = WebUI.getText(findTestObject('UC02/alert_credentials'))
            .replaceFirst(/^\(!\)\s*/, '').trim()
        WebUI.verifyEqual(message, value('genericMessage'))
        assertAnonymousLoginPage()
        return message
    }

    static void assertRequired(String field) {
        WebUI.verifyElementAttributeValue(findTestObject('UC02/input_' + field), 'aria-invalid', 'true', TIMEOUT)
        WebUI.verifyElementVisible(findTestObject('UC02/error_' + field))
        String message = WebUI.getText(findTestObject('UC02/error_' + field))
            .replaceFirst(/^\(!\)\s*/, '').trim()
        WebUI.verifyEqual(message, value('requiredMessage'))
    }

    static void evidence(String name) {
        File directory = new File(RunConfiguration.getReportFolder())
        directory.mkdirs()
        WebUI.takeScreenshot(new File(directory, name + '.png').absolutePath)
    }

    static void close() {
        try {
            WebUI.closeBrowser()
        } catch (Exception ignored) {
            // Teardown must not hide the original assertion/driver startup failure.
        }
    }
}
