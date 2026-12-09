import cinehub.RegisterChecks as Register

Register.preflight()
Map data = Register.fixture()
try {
    Register.open()
    Register.submit(data)
    Register.registered()
    Register.evidence('TC-UC01-01-registration-success')
    Register.login(data)
    Register.assertCustomer()
    Register.evidence('TC-UC01-01-customer-session')
} finally {
    Register.close()
}
