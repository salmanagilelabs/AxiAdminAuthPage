// ============================================================
//  signup.js  –  Signup wizard, Login wizard, ARM API layer
//  Depends on: auth.js (social providers), intl-tel-input
// ============================================================
(function () {
  "use strict";

  /* ═══════════════════════════════════════════════════════════
     1. SETTINGS  –  loaded from appsettings.json at boot
  ═══════════════════════════════════════════════════════════ */
  const APP = { axappurl: "", axarmurl: "" };
  const SECRETS = {
    create: "",
    emailCheck: "",
    accountDetails: "",
    accountCheck: "",
  };

  async function loadSettings() {
    try {
      const res = await fetch("appsettings.json");
      if (!res.ok) return;
      const d = await res.json();
      APP.axappurl = d.axappurl || "";
      APP.axarmurl = d.axarmurl || "";
      SECRETS.create = d.SECRETS.create;
      SECRETS.emailCheck = d.SECRETS.emailCheck;
      SECRETS.accountDetails = d.SECRETS.accountDetails;
      SECRETS.accountCheck = d.SECRETS.accountCheck;

      console.log(res);
      console.log(APP);
      console.log(SECRETS);
    } catch (e) {
      console.warn("appsettings.json not found, using defaults:", e);
    }
  }

  /* ═══════════════════════════════════════════════════════════
     2. ARM API LAYER
  ═══════════════════════════════════════════════════════════ */

  // ARM URLs resolve after settings load
  function armUrl(path) {
    const base = APP.axarmurl || "http://localhost/arm_api/ARM_APIs/api/v1";
    return base.replace(/\/$/, "") + "/" + path;
  }

  // Encrypted-key cache (one encrypt call per raw secret per session)
  const _encCache = new Map();
  async function _getEncKey(rawSecret) {
    if (_encCache.has(rawSecret)) return _encCache.get(rawSecret);
    const p = _post(armUrl("ARMGetEncryptedSecret"), {
      SecretKey: rawSecret,
    }).then((r) => {
      const enc =
        r.EncryptedSecretKey ||
        r.encryptedSecretKey ||
        r.EncryptedSecret ||
        r.encryptedSecret ||
        r.SecretKey ||
        r.secretKey ||
        r.result ||
        r.Result ||
        r.raw;
      if (!enc)
        throw new Error(
          "ARMGetEncryptedSecret: cannot read encrypted key (check response)",
        );
      return enc;
    });
    _encCache.set(rawSecret, p);
    return p;
  }

  async function _armExecute(publickey, submitdata, rawSecret) {
    const SecretKey = await _getEncKey(rawSecret);
    return _post(armUrl("ARMExecuteAPI"), {
      SecretKey,
      publickey,
      project: "axiadmin",
      submitdata,
    });
  }

  async function _armSql(publickey, sqlparams, rawSecret) {
    const SecretKey = await _getEncKey(rawSecret);
    return _post(armUrl("ARMExecuteAPI"), {
      SecretKey,
      publickey,
      Project: "axiadmin",
      getsqldata: {},
      sqlparams: sqlparams || {},
    });
  }

  async function _post(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    if (!res.ok)
      throw new Error(
        json.message || json.error || json.raw || "HTTP " + res.status,
      );
    return json;
  }

  // Domain-specific API calls
  const api = {
    emailCheck: (emailid) => _armSql("AXIEMailCheck", { emailid }, SECRETS.emailCheck),

    accountCheck: (axiaccid) =>
      _armSql("AXIAccountCheck", { axiaccid }, SECRETS.accountCheck),
    accountDetails: (axiaccid) =>
      _armSql("AXIAccountDetails", { axiaccid }, SECRETS.accountDetails),

    createAccount(payload) {
      return _armExecute(
        "CreateAXIAccount",
        {
          trace: "false",
          keyfield: "",
          dataarray: {
            data: {
              mode: "new",
              keyvalue: "",
              recordid: "0",
              dc1: {
                row1: {
                  state: payload.state,
                  country: payload.country,
                  addr: payload.addr,
                  contactpername: payload.contactpername,
                  mobno: payload.mobno,
                  taxno: payload.taxno,
                  cntrycode: payload.cntrycode,
                  emailid: payload.email,
                  orgname: payload.orgname,
                  axiaccid: payload.axiaccid,
                },
              },
            },
          },
        },
        SECRETS.create,
      );
    },

    sendQueue(email, orgname, axiaccid) {
      return _post(armUrl("ARMPushToQueue"), {
        queuename: "axiadminqueue",
        apiname: "axiadmin",
        queuedata: JSON.stringify({
          axiadmin: { emailid: email, orgname, axiaccid },
        }),
        timespandelay: "0",
      });
    },
  };


  // Export Api Globally 
  window.api = api; 

  /* ═══════════════════════════════════════════════════════════
     3. STORAGE HELPERS  (localStorage)
  ═══════════════════════════════════════════════════════════ */
  function _store(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch { }
  }
  function _load(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }

  const storage = {
    getAuth: () => _load("axiAuth", {}),
    setAuth: (v) => _store("axiAuth", v),
    getLastId: () => localStorage.getItem("axiLastLoginAccountId") || "",
    setLastId: (v) =>
      v
        ? localStorage.setItem("axiLastLoginAccountId", v)
        : localStorage.removeItem("axiLastLoginAccountId"),
  };

  /* ═══════════════════════════════════════════════════════════
     4. VALIDATION
  ═══════════════════════════════════════════════════════════ */
  const validate = {
    email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).toLowerCase()),
    axiId: (v) => /^[A-Z0-9]{5}[0-9]{3}$/.test(String(v || "").toUpperCase()),
    mobile: (v) => !v || /^[0-9+\-\s]{7,20}$/.test(v),
  };

  function generateAxiId(orgName, existingIds = []) {
    const cleaned =
      (orgName || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase() || "AXIXX";
    const prefix = cleaned.substring(0, 5).padEnd(5, "X");
    let id,
      tries = 0;
    do {
      id = prefix + String(Math.floor(Math.random() * 1000)).padStart(3, "0");
    } while (existingIds.includes(id) && ++tries < 2000);
    return id;
  }

  // Checks if an ARM SQL response indicates a row already exists
  function _rowExists(resp) {
    const rows =
      resp?.rows ||
      resp?.Rows ||
      resp?.data ||
      resp?.Data ||
      resp?.result ||
      resp?.getsqldata?.data;
    if (Array.isArray(rows)) return rows.length > 0;
    const s = JSON.stringify(resp || "");
    if (/already.exist|exists|not.available|duplicate/i.test(s)) return true;
    if (/not.found|no.data|0.row/i.test(s)) return false;
    return false;
  }

  function _extractRecordId(resp) {
    return (
      (String(resp?.result || "").match(/recordid\s*=\s*(\d+)/i) || [])[1] ||
      null
    );
  }

  function _friendlyError(err) {
    const m = String(err?.message || err || "");
    if (/Duplicate.*emailid/i.test(m))
      return "This email is already registered. Please log in instead.";
    if (/Duplicate.*axiaccid/i.test(m))
      return "This AXI Account ID is taken. Click Regenerate.";
    if (/Duplicate.*mobno/i.test(m))
      return "This mobile number is already registered.";
    if (/Duplicate/i.test(m))
      return "This value is already in use. Please try a different one.";
    if (/Failed to fetch|NetworkError|Load failed/i.test(m))
      return "Network error. Check your connection and try again.";
    return "Something went wrong. Please try again.";
  }

  /* ═══════════════════════════════════════════════════════════
     5. UI HELPERS
  ═══════════════════════════════════════════════════════════ */
  const ui = {
    showErr(el, msg) {
      if (!el) return;
      el.textContent = msg;
      el.classList.remove("d-none");
    },
    clearErr(el) {
      if (!el) return;
      el.textContent = "";
      el.classList.add("d-none");
    },
    setLoading(modalEl, loaderId, textId, on, text) {
      if (!modalEl) return;
      const loader = document.getElementById(loaderId);
      const textEl = document.getElementById(textId);
      if (!loader) return;
      loader.classList.toggle("d-none", !on);
      if (textEl && text) textEl.textContent = text;
      modalEl
        .querySelectorAll("input, select, textarea, button")
        .forEach((el) => {
          if (!loader.contains(el)) el.disabled = !!on;
        });
    },
    getModal(id) {
      const el = document.getElementById(id);
      if (!el || !window.bootstrap) return null;
      return (
        window.bootstrap.Modal.getInstance(el) || new window.bootstrap.Modal(el)
      );
    },
    showModal(id) {
      ui.getModal(id)?.show();
    },
    hideModal(id) {
      ui.getModal(id)?.hide();
    },
  };

  window.ui = ui; 

  /* ═══════════════════════════════════════════════════════════
     6. SUCCESS & WAIT
  ═══════════════════════════════════════════════════════════ */
  function triggerSignupSuccessFlow() {
    ui.showModal("signupSuccessModal");
  }
  /* ═══════════════════════════════════════════════════════════
     6. REDIRECT & SUCCESS
  ═══════════════════════════════════════════════════════════ */
  function triggerSuccessFlow(msg, axiaccid) {
    const msgEl = document.getElementById("redirectModalMessage");
    if (msgEl) msgEl.innerText = msg;
    ui.showModal("redirectModal");
    setTimeout(() => {
      let url = APP.axappurl || "/";
      url += url.includes("?") ? "&" : "?";
      window.location.href = url + axiaccid;
    }, 2000);
  }

  /* ═══════════════════════════════════════════════════════════
     7. SIGNUP WIZARD
         Step 1 – email validate  (#signupform)
         Step 2 – company details (#axiCompanyDetailsModal)
  ═══════════════════════════════════════════════════════════ */
  function initSignup() {
    const signupModalEl = document.getElementById("signupform");
    const companyModalEl = document.getElementById("axiCompanyDetailsModal");
    if (!signupModalEl || !companyModalEl) return;

    // ── DOM refs ──────────────────────────────────────────
    const emailInput = document.getElementById("axi-email");
    const signupNextBtn = document.getElementById("axi-signup-next-btn");
    const signupErrEl = document.getElementById("axi-account-error");

    const companyForm = document.getElementById("axi-company-form");
    const companyErrEl = document.getElementById("axi-company-error");
    const accountErrEl = document.getElementById("axi-account-error"); // re-used in company modal
    const orgNameInput = document.getElementById("axi-company-org-name");
    const countryInput = document.getElementById("axi-country");
    const stateInput = document.getElementById("axi-state");
    const addressInput = document.getElementById("axi-address");
    const contactInput = document.getElementById("axi-contact-person");
    const taxNoInput = document.getElementById("axi-tax-no");
    const mobileInput = document.getElementById("axi-mobile");
    const accountIdInput = document.getElementById("axi-account-id");
    const regenerateBtn = document.getElementById("axi-regenerate-id");
    const companyAccountErrEl = document.getElementById("axi-company-error"); // alias
    

    // ── intl-tel-input ────────────────────────────────────
    let iti = null;
    if (mobileInput && window.intlTelInput) {
      iti = window.intlTelInput(mobileInput, {
        initialCountry: "in",
        separateDialCode: true,
        nationalMode: true,
        countrySearch: true,
        dropdownContainer: companyModalEl || document.body,
        utilsScript:
          "https://cdn.jsdelivr.net/npm/intl-tel-input@23.8.0/build/js/utils.js",
      });
      // Sync country name → country text field
      const syncCountry = () => {
        try {
          if (countryInput)
            countryInput.value = iti.getSelectedCountryData()?.name || "";
        } catch { }
      };
      mobileInput.addEventListener("countrychange", () => {
        mobileInput.value = "";
        syncCountry();
      });
      syncCountry();
    }

    // ── Reset loaders when modals close ──────────────────
    signupModalEl.addEventListener("hidden.bs.modal", () =>
      ui.setLoading(
        signupModalEl,
        "axi-signup-loader",
        "axi-signup-loader-text",
        false,
      ),
    );
    companyModalEl.addEventListener("hidden.bs.modal", () =>
      ui.setLoading(
        companyModalEl,
        "axi-companydetails-loader",
        "axi-companydetails-loader-text",
        false,
      ),
    );

    // ── Expose globally so auth.js social handler can call it ──
    window.openCompanyDetailsModal = async function () {

      let generatedAccId = "";
      ui.hideModal("signupform");
      // Pre-fill email from social session if available
      const social = _getSocialUser();
      if (social?.email && emailInput) emailInput.value = social.email;
      // Auto-generate an AXI ID placeholder

      let foundValidId = false;



      for (let i = 0; i < 4; i++) {
        generatedAccId = generateAxiId(orgNameInput?.value || "");

        const response = await api.accountCheck(generatedAccId);
        const rows = response?.["AXI Account Check"]?.rows;
        if (response?.success === true && rows?.length === 0) {
          if (accountIdInput && !accountIdInput.value) {
            accountIdInput.value = generatedAccId;
          }

          foundValidId = true;
          break;


        }
      }

      ui.showModal("axiCompanyDetailsModal");

      if (!foundValidId) {
        ui.showErr(companyAccountErrEl, "Unable generate a unique Axi Account Id. Please try regenerating");
      }

    }






    // ── Step 1: email validation → open company modal ─────
    if (emailInput) {
      emailInput.addEventListener("input", () => {
        ui.clearErr(signupErrEl);
        if (signupNextBtn)
          signupNextBtn.disabled = !validate.email(emailInput.value.trim());
      });
      if (signupNextBtn) signupNextBtn.disabled = true; // off by default
    }

    signupModalEl.addEventListener("shown.bs.modal", () => {
      ui.clearErr(signupErrEl);
      if (emailInput) emailInput.focus();
    });

    document
      .getElementById("axi-account-form")
      ?.addEventListener("submit", async (e) => {
        e.preventDefault();
        ui.clearErr(signupErrEl);
        const email = emailInput.value.trim();
        if (!validate.email(email)) {
          ui.showErr(signupErrEl, "Please enter a valid email address.");
          return emailInput.focus();
        }
        try {

          const resp = await api.emailCheck(email);

          // {"success":true,"AXI Email Check":{"success":true,"fields":[{"name":"emailid","datatype":"string"}],"rows":[{"emailid":"arjun.s@agile-labs.com"}]}}

          if (resp?.success === true && resp?.["AXI Email Check"]) {
            const axiEmailCheckObj = resp?.["AXI Email Check"];

            if (axiEmailCheckObj?.fields?.[0]?.name === "emailid" && axiEmailCheckObj?.rows?.[0]?.emailid.toLowerCase() === email.toLowerCase()) {
              ui.showErr(
                signupErrEl,
                "This email is already registered. Please log in.",
              );
              return;
            } else {
              ui.setLoading(
                signupModalEl,
                "axi-signup-loader",
                "axi-signup-loader-text",
                true,
                "Checking email…",
              );
              // throw Object.assign(new Error("DUP_EMAIL"), { code: "DUP_EMAIL" });
              window.openCompanyDetailsModal();

            }
          }

        } catch (err) {
          ui.setLoading(
            signupModalEl,
            "axi-signup-loader",
            "axi-signup-loader-text",
            false,
          );
          if (err.code === "DUP_EMAIL")
            ui.showErr(
              signupErrEl,
              "This email is already registered. Please log in.",
            );
          else ui.showErr(signupErrEl, _friendlyError(err));
        }
      });

    // ── Auto-generate AXI ID when org name is typed ───────
    orgNameInput?.addEventListener("input", () => {
      if (accountIdInput && !accountIdInput._manualEdit)
        accountIdInput.value = generateAxiId(orgNameInput.value.trim());
    });
    accountIdInput?.addEventListener("input", () => {
      if (accountIdInput)
        accountIdInput._manualEdit = accountIdInput.value.length > 0;
    });
    regenerateBtn?.addEventListener("click", async () => {
      if (accountIdInput) {
        accountIdInput._manualEdit = false;
        accountIdInput.value = generateAxiId(orgNameInput?.value.trim() || "");
         const response = await api.accountCheck(accountIdInput?.value);
        const rows = response?.["AXI Account Check"]?.rows;
        const fields = response?.["AXI Account Check"]?.fields; 
        if (response?.success === true && fields !== null > 0 && rows?.length > 0 ) {
          ui.showErr(companyAccountErrEl, "Axi Account Id Already Exists Please regenerate a New AxiAccountId"); 
        }
      }
    });

     orgNameInput.addEventListener("blur", async (event) => {
      const currentAccId = accountIdInput.value.trim(); 

      if (!currentAccId) {
        return; 
      }

       const response = await api.accountCheck(currentAccId);
        const rows = response?.["AXI Account Check"]?.rows;
        const fields = response?.["AXI Account Check"]?.fields; 
        if (response?.success === true && fields !== null && rows?.length > 0 ) {
          ui.showErr(companyAccountErrEl, "Axi Account Id Already Exists Please regenerate a New AxiAccountId"); 
        }



    })

    accountIdInput.addEventListener("blur", async (event) => {
      const currentAccId = accountIdInput.value.trim(); 

      if (!currentAccId) {
        return; 
      }

       const response = await api.accountCheck(currentAccId);
        const rows = response?.["AXI Account Check"]?.rows;
        const fields = response?.["AXI Account Check"]?.fields; 
        if (response?.success === true && fields !== null && rows?.length > 0 ) {
          ui.showErr(companyAccountErrEl, "Axi Account Id Already Exists Please regenerate a New AxiAccountId"); 
        }



    })

    // ── Step 2: company details → create account ──────────
    companyForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      ui.clearErr(companyErrEl);

      const email = emailInput?.value.trim() || _getSocialUser()?.email || "";
      const axiaccid = (accountIdInput?.value || "").trim().toUpperCase();
      const orgname = orgNameInput?.value.trim() || "";
      const mobileRaw = mobileInput?.value?.trim() || "";

      // Validate AXI account ID
      if (!validate.axiId(axiaccid)) {
        ui.showErr(
          companyErrEl,
          "AXI Account ID must be 5 letters/numbers followed by 3 digits.",
        );
        return accountIdInput?.focus();
      }

      // Validate mobile (mandatory)
      if (!mobileRaw) {
        ui.showErr(companyErrEl, "Please enter your mobile number.");
        return mobileInput?.focus();
      }
      if (iti ? !iti.isValidNumber() : !validate.mobile(mobileRaw)) {
        ui.showErr(
          companyErrEl,
          "Please enter a valid mobile number for the selected country.",
        );
        return mobileInput?.focus();
      }

      // Extract dial code + national number
      let cntrycode = "",
        mobno = mobileRaw;
      if (iti) {
        cntrycode = iti.getSelectedCountryData()?.dialCode || "";
        const e164 = iti.getNumber() || "";
        mobno = e164
          .replace(/^\+/, "")
          .replace(new RegExp("^" + cntrycode), "");
      }

      const payload = {
        email,
        orgname,
        axiaccid,
        country: countryInput?.value.trim() || "",
        state: stateInput?.value.trim() || "",
        addr: addressInput?.value.trim() || "",
        contactpername: contactInput?.value.trim() || "",
        taxno: taxNoInput?.value.trim() || "",
        cntrycode,
        mobno,
      };

      try {
        ui.setLoading(
          companyModalEl,
          "axi-companydetails-loader",
          "axi-companydetails-loader-text",
          true,
          "Creating your AXI account…",
        );

        // Check for duplicate AXI ID
        const idCheck = await api.accountCheck(axiaccid);
        if (_rowExists(idCheck))
          throw Object.assign(new Error("DUP_ID"), { code: "DUP_ID" });

        // Create account
        const createResp = await api.createAccount(payload);
        const recordid = _extractRecordId(createResp);

        // Cache auth record locally
        const auth = storage.getAuth();
        auth[axiaccid] = { recordid };
        const details = await api.accountDetails(axiaccid);
        auth[axiaccid].details = details;
        storage.setAuth(auth);

        // Send to admin queue
        // await api.sendQueue(payload.email, payload.orgname, axiaccid);

        storage.setLastId(axiaccid);
        ui.setLoading(
          companyModalEl,
          "axi-companydetails-loader",
          "axi-companydetails-loader-text",
          false,
        );
        // triggerSuccessFlow("Account created successfully!", axiaccid);
        triggerSignupSuccessFlow();
      } catch (err) {
        ui.setLoading(
          companyModalEl,
          "axi-companydetails-loader",
          "axi-companydetails-loader-text",
          false,
        );
        if (err.code === "DUP_ID")
          ui.showErr(
            companyErrEl,
            "This AXI Account ID is already taken. Click Regenerate.",
          );
        else ui.showErr(companyErrEl, _friendlyError(err));
      }
    });
  }

  function _getSocialUser() {
    try {
      return JSON.parse(sessionStorage.getItem("axi_social_user"));
    } catch {
      return null;
    }
  }

  /* ═══════════════════════════════════════════════════════════
     8. LOGIN FLOW
         Step 1 – AXI Account ID  →  verify exists via API
         Step 2 – Password        →  redirect to app
         (Real credential check is delegated to the AXI app)
  ═══════════════════════════════════════════════════════════ */
  function initLogin() {
    const loginModalEl = document.getElementById("staticBackdrop");
    if (!loginModalEl) return;

    const loginForm = document.getElementById("axi-login-form");
    const loginErrEl = document.getElementById("axi-login-error");
    const idInput = document.getElementById("axi-login-account-id");
    const passwordInput = document.getElementById("axi-login-password");
    const rememberChk = document.getElementById("axi-login-remember");
    const step1 = document.getElementById("axi-login-step-1");
    const step2 = document.getElementById("axi-login-step-2");
    const continueBtn = document.getElementById("axi-login-continue");
    const backBtn = document.getElementById("axi-login-back");

    function showStep(n) {
      ui.clearErr(loginErrEl);
      step1?.classList.toggle("d-none", n !== 1);
      step2?.classList.toggle("d-none", n !== 2);
      if (n === 1) idInput?.focus();
      if (n === 2) {
        if (passwordInput) passwordInput.value = "";
        passwordInput?.focus();
      }
    }

    // Pre-fill saved account ID when modal opens
    loginModalEl.addEventListener("shown.bs.modal", () => {
      showStep(1);
      const saved = storage.getLastId();
      if (saved && idInput) idInput.value = saved;
    });

    // ── Step 1 Continue: verify account exists ────────────
    continueBtn?.addEventListener("click", async () => {
      ui.clearErr(loginErrEl);
      const accountId = idInput?.value.trim().toUpperCase() || "";
      if (!accountId)
        return ui.showErr(loginErrEl, "Please enter your AXI Account ID.");
      if (!validate.axiId(accountId))
        return ui.showErr(
          loginErrEl,
          "AXI Account ID must be 5 letters/numbers followed by 3 digits.",
        );

      continueBtn.disabled = true;
      try {
        const resp = await api.accountCheck(accountId);
        // if (!_rowExists(resp)) {
        //   ui.showErr(
        //     loginErrEl,
        //     "AXI Account ID not found. Please sign up first.",
        //   );
        // } 
        if (resp?.success === true && resp?.["AXI Account Check"]) {
          const axiAccountCheckObj = resp?.["AXI Account Check"];

          if (axiAccountCheckObj?.fields === null || !axiAccountCheckObj?.fields) {
            ui.showErr(
              loginErrEl,
              "AXI Account ID not found. Please sign up first.",
            );
            return;
          } else {
            showStep(2);
          }
        }
        // else {
        //   showStep(2);
        // }
      } catch (err) {
        ui.showErr(loginErrEl, _friendlyError(err));
      } finally {
        continueBtn.disabled = false;
      }
    });

    backBtn?.addEventListener("click", () => showStep(1));

    // ── Step 2 Submit: redirect to AXI app ───────────────
    //    The AXI app handles real credential verification.
    loginForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      ui.clearErr(loginErrEl);
      const accountId = idInput?.value.trim().toUpperCase() || "";
      const password = passwordInput?.value || "";

      if (!accountId || !password)
        return ui.showErr(loginErrEl, "Please complete all fields.");
      if (!validate.axiId(accountId))
        return ui.showErr(loginErrEl, "Invalid AXI Account ID format.");

      if (!rememberChk || rememberChk.checked) storage.setLastId(accountId);
      else storage.setLastId("");

      ui.hideModal("staticBackdrop");
      triggerSuccessFlow("Login successful! Welcome back.", accountId);
    });
  }

  /* ═══════════════════════════════════════════════════════════
     9. BOOT
  ═══════════════════════════════════════════════════════════ */
  document.addEventListener("DOMContentLoaded", async () => {
    await loadSettings();
    initSignup();
    initLogin();
  });
})();

getRegion();
function getRegion() {
  fetch("https://ipapi.co/json/")
    .then((response) => response.json())
    .then((data) => {
      console.log(data.city);
      console.log(data.region); // State/Province
      console.log(data.country_name);
    })
    .catch((error) => console.error("Error:", error));
}

async function validateSocialEmail(user, isLogin){
  try{
    const response = await api.emailCheck(user.email); 
    const rows = response?.["AXI Email Check"]?.rows; 

    if (response?.success && rows?.length > 0) {
      if (!isLogin) {
        return false;  
      }
    }

    return true; 
  }catch(error) {
    console.l

  }
}

window.validateSocialEmail = validateSocialEmail; 

