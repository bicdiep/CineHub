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

/** UC01 uses UI-created, unique QA accounts; no shared fixture or other case is required. */
class RegisterChecks {
    static final int TIMEOUT = 15
    static final String BUILD1 = 'c9af18f676216def880517230edc6ae239602d9f'

    static String value(String name) {
        String override = System.getenv('CINEHUB_' + name.replaceAll(/([a-z])([A-Z])/, '$1_$2').toUpperCase())
        String result = override != null ? override : GlobalVariable."${name}"?.toString()
        if (!result?.trim()) KeywordUtil.markFailedAndStop('Missing configuration: ' + name)
        return result
    }

    static String git(File root, String... args) {
        Process process = new ProcessBuilder(['git', '-C', root.absolutePath] + (args as List))
            .redirectErrorStream(true).start()
        String output = process.inputStream.getText('UTF-8').trim()
        if (process.waitFor() != 0) KeywordUtil.markFailedAndStop('Cannot verify AUT baseline: ' + output)
        return output
    }

    static String baseUrl() {
        String result = value('baseUrl').replaceAll('/+$', '')
        URI uri = new URI(result)
        if (!(uri.scheme in ['http', 'https']) || !uri.host || uri.userInfo || uri.query || uri.fragment ||
            (uri.path && uri.path != '/')) KeywordUtil.markFailedAndStop('baseUrl must be the dedicated QA origin.')
        return result
    }

    static void preflight() {
        File root = new File(value('autRoot'))
        String expected = System.getenv('CINEHUB_EXPECTED_AUT_COMMIT')?.trim()
        if (!expected) {
            try { expected = GlobalVariable."expectedAutCommit"?.toString()?.trim() }
            catch (MissingPropertyException ignored) { /* Existing build-1 profiles remain valid. */ }
        }
        // A private AUT-side baseline also works when Studio caches the generated globals class.
        File baseline = new File(root, '.env.katalon')
        if (!expected && baseline.isFile()) {
            String line = baseline.readLines('UTF-8').find { it.startsWith('EXPECTED_AUT_COMMIT=') }
            expected = line?.substring('EXPECTED_AUT_COMMIT='.length())?.trim()
        }
        if (expected && !(expected ==~ /[a-f0-9]{40}/))
            KeywordUtil.markFailedAndStop('expectedAutCommit must be the full recorded application commit.')
        if (!expected) {
            expected = BUILD1
            WebUI.verifyEqual(git(root, 'rev-parse', 'build-1^{commit}'), BUILD1)
        }
        WebUI.verifyEqual(git(root, 'rev-parse', 'HEAD'), expected)
        WebUI.verifyEqual(git(root, 'status', '--porcelain', '--untracked-files=no'), '')
        WebUI.comment('SCRUM-142 AUT commit: ' + expected + '; origin: ' + baseUrl())
        WebUI.comment('Tester: ' + value('tester') + '; execution: ' + java.time.OffsetDateTime.now())
        WebUI.comment('Run against a dedicated QA database; verify both AUT processes start from autRoot.')
    }

    static Map fixture() {
        String id = UUID.randomUUID().toString().replace('-', '')
        return [fullName: 'QA UC01 ' + id.take(8), email: 'uc01-' + id + '@example.test',
            phone: '09' + String.format('%08d', new Random().nextInt(100000000)),
            password: 'Qa1!' + id, confirmPassword: 'Qa1!' + id]
    }

    static void open() {
        RunConfiguration.setWebDriverPreferencesProperty('args', ['--incognito'])
        WebUI.openBrowser('')
        registerPage()
        anonymous()
        WebUI.comment('Browser: ' + DriverFactory.webDriver.capabilities.browserName + ' ' +
            DriverFactory.webDriver.capabilities.browserVersion)
    }

    static void registerPage() {
        WebUI.navigateToUrl(baseUrl() + '/register')
        WebUI.waitForElementVisible(findTestObject('UC01/button_register'), TIMEOUT)
        WebUI.verifyElementAttributeValue(findTestObject('UC01/tab_customer'), 'aria-selected', 'true', TIMEOUT)
    }

    static void submit(Map data) {
        ['fullName', 'email', 'phone'].each { field ->
            WebUI.setText(findTestObject('UC01/input_' + field), data[field].toString())
        }
        WebUI.setMaskedText(findTestObject('UC01/input_password'), data.password.toString())
        WebUI.setMaskedText(findTestObject('UC01/input_confirmPassword'), data.confirmPassword.toString())
        WebUI.click(findTestObject('UC01/button_register'))
    }

    static void waitPath(String path) {
        new WebDriverWait(DriverFactory.webDriver, Duration.ofSeconds(TIMEOUT)).until {
            new URI(DriverFactory.webDriver.currentUrl).path == path
        }
        WebUI.verifyEqual(new URI(WebUI.getUrl()).path, path)
    }

    static Map session() {
        String response = ((JavascriptExecutor) DriverFactory.webDriver).executeAsyncScript('''
            const done = arguments[arguments.length - 1];
            fetch('/api/v1/auth/me', {credentials:'include', cache:'no-store'})
              .then(async r => { const b = await r.json();
                done(JSON.stringify({status:r.status, role:b.role, code:b.error?.code})); })
              .catch(() => done(JSON.stringify({status:0, code:'NETWORK_FAILURE'})));
        ''').toString()
        return (Map) new JsonSlurper().parseText(response)
    }

    static void anonymous() {
        Map actual = session()
        WebUI.verifyEqual(actual.status, 401)
        WebUI.verifyEqual(actual.code, 'SESSION_INVALID')
    }

    static String text(String object) {
        WebUI.waitForElementVisible(findTestObject('UC01/' + object), TIMEOUT)
        return WebUI.getText(findTestObject('UC01/' + object)).replaceFirst(/^(?:\(!\)|✓)\s*/, '').trim()
    }

    static void registered() {
        waitPath('/login')
        WebUI.verifyEqual(new URI(WebUI.getUrl()).query, 'registered=1')
        WebUI.verifyEqual(text('notice_success'), 'Đăng ký thành công. Vui lòng đăng nhập.')
        anonymous()
    }

    static void login(Map data) {
        WebUI.navigateToUrl(baseUrl() + '/login')
        WebUI.waitForElementVisible(findTestObject('UC01/input_email'), TIMEOUT)
        WebUI.setText(findTestObject('UC01/input_email'), data.email.toString())
        WebUI.setMaskedText(findTestObject('UC01/input_loginPassword'), data.password.toString())
        WebUI.click(findTestObject('UC01/button_login'))
    }

    static void assertCustomer() {
        waitPath('/')
        Map actual = session()
        WebUI.verifyEqual(actual.status, 200)
        WebUI.verifyEqual(actual.role, 'CUSTOMER')
    }

    static void evidence(String name) {
        File directory = new File(RunConfiguration.getReportFolder())
        directory.mkdirs()
        WebUI.takeScreenshot(new File(directory, name + '.png').absolutePath)
    }

    static void close() {
        try { WebUI.closeBrowser() } catch (Exception ignored) { /* Retain the original failure. */ }
    }
}
