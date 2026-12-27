# vermoegen-gmbh-skr04: expected results on SKR04 2027

The SKR04 copy of `vermoegen-gmbh` posts the same bookings with the test-chart accounts renumbered to SKR04
(`tests/fixtures/tenants/demo/companies/vermoegen-gmbh-skr04/account-map.csv`, one SKR04 account per test-chart account).
So these files are the values of `tests/fixtures/expected/vermoegen-gmbh/`, with the account numbers replaced
by the same map and the rows sorted by the new numbers. Account names are left out (DATEV names stay
out of the repository). The Personenkonten files are the same, because contacts and their numbers don't
depend on the chart.

The test runs only where SKR04 is installed locally (`make skr04`); CI skips it.

**Status: awaiting review**, like the values they come from. Never change these values to make a test
pass; report the difference instead.
