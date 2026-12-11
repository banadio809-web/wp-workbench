const tpAutoTranslator = (function (window, $) {
  // get plugin configuration object.
  const configData = window.extradata;
  const { ajax_url: ajaxUrl, extra_class: rtlClass } = configData;
  let nonce = configData.nonce;
  const dict_id = new Array();
  const gettxt_id = new Array();
  let chromeAIStatus = false;
  let edgeAIStatus = false;
  let previousSelectedLang = null;
  onLoad();

  async function onLoad() {
    // Update localStorage with current language values
    updateLanguageStorage();

    // create strings modal
    createStringsModal("yandex");

    //create strings modal - check Chrome status with current language values
    chromeAIStatus = await checkBuiltinAILangStatus('chrome');
    edgeAIStatus = await checkBuiltinAILangStatus('edge');
    createStringsModal('chrome-ai-translator');
  }

   async function checkBuiltinAILangStatus(provider){
    const status = await ChromeAiTranslator.languageSupportedStatus(
      localStorage.getItem("page_lang"),
      localStorage.getItem("language_code"),
      localStorage.getItem("target_language_name"),
      localStorage.getItem("source_language_name"),
      provider
    );
    return status;
  }

  function isBuiltinAILangReady(status) {
    return !!(status && status.supported === true);
  }

  function escapeHtmlAttr(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getLanguageNotSupportedDetails(provider, status) {
    const browserLabel = provider === 'edge' ? 'Edge' : 'Chrome';
    const fallbackUrl = (typeof ChromeAiTranslator !== 'undefined' && ChromeAiTranslator.getSupportedLanguagesDocsUrl)
      ? ChromeAiTranslator.getSupportedLanguagesDocsUrl(provider)
      : (provider === 'edge'
        ? 'https://microsoftedge.github.io/Demos/built-in-ai/playgrounds/translator-api/'
        : 'https://developer.chrome.com/docs/ai/translator-api');

    if (status && status.supported === false && status.reason === 'language_not_supported') {
      return {
        message: status.message || `This language is not supported by ${browserLabel} AI yet.`,
        url: status.supported_languages_url || fallbackUrl,
      };
    }

    return {
      message: `This language is not supported by ${browserLabel} AI yet.`,
      url: fallbackUrl,
    };
  }

  function getLanguageNotSupportedButton(provider, status) {
    const details = getLanguageNotSupportedDetails(provider, status);
    return `<button class="tpa-builtin-ai-disabled-message tpa-provider-btn error error-disabled" disabled title="${escapeHtmlAttr(details.message)}">Not Supported</button>`;
  }

  function getLanguageNotSupportedCta(provider, status) {
    const details = getLanguageNotSupportedDetails(provider, status);
    return `<span class="tpa-provider-cta-btn tpa-provider-cta-btn--muted" title="${escapeHtmlAttr(details.message)}">Unsupported language</span>`;
  }

  function getVisibleBuiltinAIProviders() {
    if (typeof ChromeAiTranslator === 'undefined') {
      return ['chrome', 'edge'];
    }
    const browserType = ChromeAiTranslator.getBrowserType();
    if (browserType === 'Edge') {
      return ['edge'];
    }
    if (browserType === 'Chrome') {
      return ['chrome'];
    }
    return ['chrome', 'edge'];
  }

  function getBuiltinAISettingsPageUrl() {
    // Try to get admin URL from various sources
    if (typeof ajaxurl !== 'undefined') {
      // Extract admin URL from ajaxurl (e.g., /wp-admin/admin-ajax.php)
      const adminBase = ajaxurl.replace('/admin-ajax.php', '');
      return adminBase + '/options-general.php?page=translatepress-tpap-dashboard&tab=settings';
    }
    // Fallback: construct from current location
    const currentPath = window.location.pathname;
    const adminMatch = currentPath.match(/^(.+\/wp-admin)/);
    if (adminMatch) {
      return adminMatch[1] + '/options-general.php?page=translatepress-tpap-dashboard&tab=settings';
    }
    // Last resort: relative path
    return '/wp-admin/options-general.php?page=translatepress-tpap-dashboard&tab=settings';
  }

  function openBuiltinAISettingsPage() {
    window.open(getBuiltinAISettingsPageUrl(), '_blank', 'noopener,noreferrer');
  }

  function hasBuiltinAIConfigurationError(provider) {
    if (typeof ChromeAiTranslator === 'undefined') {
      return true;
    }

    const bypassBrowser = configData.chrome_ai_bypass_browser_check === '1';
    const bypassSecure = configData.chrome_ai_bypass_secure_check === '1';
    const bypassApi = configData.chrome_ai_bypass_api_check === '1';

    if (!ChromeAiTranslator.checkBrowserCompatibility(provider) && !bypassBrowser) {
      return true;
    }

    const apiAvailable = ChromeAiTranslator.checkApiAvailability() || bypassApi;
    const secureConnection = ChromeAiTranslator.checkSecureConnection() || window.isSecureContext || bypassSecure;

    if (!apiAvailable && !secureConnection) {
      return true;
    }

    if (!apiAvailable) {
      return true;
    }

    return false;
  }

  function hasChromeConfigurationError() {
    return hasBuiltinAIConfigurationError('chrome');
  }

  function hasEdgeConfigurationError() {
    return hasBuiltinAIConfigurationError('edge');
  }

  // Check if language is unsupported (not in supported languages list)
  function isLanguageUnsupported(sourceLanguage, targetLanguage, provider = 'chrome') {
    if (!sourceLanguage || !targetLanguage) {
      return false; // Can't determine if unsupported without language codes
    }
    
    // Use centralized Chrome AI Translator utility methods
    if (typeof ChromeAiTranslator === 'undefined') {
      return false; // If ChromeAiTranslator not loaded, can't check
    }
    
    return !ChromeAiTranslator.isLanguageSupported(sourceLanguage, provider) || 
           !ChromeAiTranslator.isLanguageSupported(targetLanguage, provider);
  }

  // Check if language pack is required (language is supported but pack not installed)
  async function isLanguagePackRequired(sourceLanguage, targetLanguage, provider = 'chrome') {
    if (isLanguageUnsupported(sourceLanguage, targetLanguage, provider)) {
      return false;
    }
    
    // Use centralized Chrome AI Translator utility methods
    if (typeof ChromeAiTranslator === 'undefined') {
      return false; // Can't check pack status if ChromeAiTranslator not loaded
    }
    
    // Check if browser API is available
    if (!ChromeAiTranslator.checkApiAvailability()) {
      return false; // Can't check pack status if API not available
    }
    
    // Check language pair availability using centralized method
    try {
      const status = await ChromeAiTranslator.languagePairAvality(sourceLanguage, targetLanguage);
      
      // If status indicates pack is required or downloading, return true
      if (status === "after-download" || status === "downloadable" || status === "unavailable" || status === "downloading") {
        return true;
      }
      
      // If status is not 'readily' or 'available', pack might be required
      if (status !== 'readily' && status !== 'available' && status !== false) {
        return true;
      }
    } catch (error) {
      // If check fails, assume it's not a pack issue
      console.log('Language pack check failed:', error);
      return false;
    }
    
    return false;
  }

  function getBuiltinAIConfigureButton(provider) {
    const icons = { error: extradata['error_preview'] };
    const TPA_IMG = (key) => icons[key];
    return `
      <button type="button" class="tpa-builtin-ai-disabled-message tpa-provider-btn error tpa-builtin-ai-open-settings" data-builtin-ai-provider="${provider}">
        <img src="${TPA_IMG('error')}" alt="error" style="height:16px; vertical-align:middle; margin-right:5px;">
        Configure
      </button>
    `;
  }

  function getBuiltinAIDisabledButton(provider, status) {
    const icons = { error: extradata['error_preview'] };
    const TPA_IMG = (key) => icons[key];
    const providerLabels = {
      chrome: 'Chrome Built-in AI',
      edge: 'Edge Built-in AI'
    };

    if (isBuiltinAILangReady(status)) {
      const buttonId = provider === 'edge' ? 'tpa_edge_ai_translate_btn' : 'tpa_chrome_ai_translate_btn';
      return `<button id="${buttonId}" class="tpa-provider-btn translate" data-translate-engen="chrome-ai-translator" data-builtin-ai-provider="${provider}">Translate</button>`;
    }

    const hasConfigError = provider === 'edge' ? hasEdgeConfigurationError() : hasChromeConfigurationError();
    if (hasConfigError) {
      return `
        <button type="button" class="tpa-builtin-ai-disabled-message tpa-provider-btn error tpa-builtin-ai-open-settings" data-builtin-ai-provider="${provider}">
          <img src="${TPA_IMG('error')}" alt="error" style="height:16px; vertical-align:middle; margin-right:5px;">
          Configure
        </button>
      `;
    }

    if (status && status.reason === 'language_not_supported') {
      return getLanguageNotSupportedButton(provider, status);
    }

    return `
      <button class="tpa-builtin-ai-disabled-message tpa-provider-btn error error-disabled" disabled>
        Not Supported
      </button>
    `;
  }

  async function updateBuiltinAIButton(provider) {
    const providerLabels = {
      chrome: 'Chrome Built-in AI',
      edge: 'Edge Built-in AI'
    };
    const status = provider === 'edge' ? edgeAIStatus : chromeAIStatus;
    const $row = $('#tpa-dialog').find('tr').filter(function() {
      return $(this).text().indexOf(providerLabels[provider]) !== -1;
    });

    if ($row.length > 0) {
      const $buttonCell = $row.find('td').eq(1);
      const sourceLanguage = localStorage.getItem("page_lang");
      const targetLanguage = localStorage.getItem("language_code");

      if (isBuiltinAILangReady(status)) {
        $buttonCell.html(getBuiltinAIDisabledButton(provider, status));
        const buttonId = provider === 'edge' ? '#tpa_edge_ai_translate_btn' : '#tpa_chrome_ai_translate_btn';
        $(buttonId).off('click').on("click", function () {
          onBuiltinAITranslateClick(provider);
        });
      } else if ((provider === 'edge' ? hasEdgeConfigurationError() : hasChromeConfigurationError())) {
        $buttonCell.html(getBuiltinAIDisabledButton(provider, status));
      } else {
        const packRequired = await isLanguagePackRequired(sourceLanguage, targetLanguage, provider);
        if (packRequired) {
          $buttonCell.html(getBuiltinAIConfigureButton(provider));
        } else {
          $buttonCell.html(getBuiltinAIDisabledButton(provider, status));
        }
      }
    }
  }

  async function updateChromeAIButton() {
    await updateBuiltinAIButton('chrome');
  }

  async function updateEdgeAIButton() {
    await updateBuiltinAIButton('edge');
  }

  // Helper function to update localStorage with current language values
  function updateLanguageStorage() {
    var default_lang = $("#trp-language-select")
      .find("option:first-child")
      .val();
    var getSelectedlang = $("#trp-language-select").val();
    var getTargetlangName = $("#trp-language-select").find("option:selected").text();
    var getDefaultlangName = $("#trp-language-select").find("option:first-child").text();
    
    if (getSelectedlang) {
      var pageLang = tpa_language_code(default_lang);
      var defaultLang = tpa_language_code(getSelectedlang);
      
      localStorage.setItem("page_lang", pageLang);
      localStorage.setItem("language_code", defaultLang);
      localStorage.setItem("lang", defaultLang);
      localStorage.setItem("language_name", getSelectedlang);
      localStorage.setItem("default_language", default_lang);
      localStorage.setItem("source_language_name", getDefaultlangName);
      localStorage.setItem("target_language_name", getTargetlangName);
    }
  }

  function initialize() {
    var default_lang = $("#trp-language-select")
      .find("option:first-child")
      .val();
    var getSelectedlang = $("#trp-language-select").val();

    // Embbed Auto Translate button inside Translatepress editor
    if ($("#tpa-auto-btn").length === 0) {
      addAutoTranslatepressBtn(default_lang, getSelectedlang);
    }

    //append auto translate settings model
    settingsModel();

    //on click on auto tranlsate button
    $("#tpa-auto-btn").on("click", function () {
      openSettingsModel();
    });

    //on click on yandex transllate button
    $("#tpa_yandex_translate_btn").on("click", function () {
      onYandexTranslateClick();
    });

    $(document).on('click', '#tpa_chrome_ai_translate_btn, #tpa_edge_ai_translate_btn', function () {
      onBuiltinAITranslateClick($(this).data('builtin-ai-provider') || 'chrome');
    });

    $(document).on('click', '.tpa-builtin-ai-open-settings, .tpa-chrome-open-settings', function(e) {
      e.preventDefault();
      openBuiltinAISettingsPage();
    });

    //on click on merge button
    $(".save_it").on("click", onSaveClick);
  }
  // open popup on autotranslate button click
  function openSettingsModel() {
    const seoEnabled = (typeof configData !== "undefined" && configData && configData.seo_enabled === "1") || (typeof window !== "undefined" && window.extradata && window.extradata.seo_enabled === "1");
    const seoGroupLabel = (typeof configData !== "undefined" && configData && configData.seo_meta_group_label) ? configData.seo_meta_group_label : ((typeof window !== "undefined" && window.extradata && window.extradata.seo_meta_group_label) ? window.extradata.seo_meta_group_label : "Meta Information");

    // Reset ID collectors for each open.
    dict_id.length = 0;
    gettxt_id.length = 0;

    //Get Dictionary Ids (String List)
    $('#trp-string-categories optgroup option[data-group="String List"]').each(
      function () {
        var database_id = $(this).attr("data-database-id");
        if (database_id && dict_id.indexOf(database_id) === -1) {
          dict_id.push(database_id);
        }
      }
    );

    // Include SEO / Meta Information dictionary strings when SEO helpers are available.
    if (seoEnabled) {
      const metaSelector = '#trp-string-categories optgroup option[data-group="' + seoGroupLabel + '"], #trp-string-categories optgroup option[data-group="Meta Information"], #trp-string-categories optgroup option[data-group="SEO / Meta Information"]';
      $(metaSelector).each(function () {
        var database_id = $(this).attr("data-database-id");
        if (database_id && dict_id.indexOf(database_id) === -1) {
          dict_id.push(database_id);
        }
      });
    }

    //Get Gettext Ids
    $(
      '#trp-string-categories optgroup option[data-group="Gettext Strings"]'
    ).each(function () {
      var database_id = $(this).attr("data-database-id");
      if (database_id && gettxt_id.indexOf(database_id) === -1) {
        gettxt_id.push(database_id);
      }
    });

    var getSelectedlang = $("#trp-language-select").val();
    var getTargetlangName = $("#trp-language-select").find("option:selected").text();
    var getDefaultlangName = $("#trp-language-select").find("option:first-child").text()
    var default_lang = $("#trp-language-select")
      .find("option:first-child")
      .val();
    var defaultLang = tpa_language_code(getSelectedlang);
    localStorage.setItem("language_code", defaultLang);
    localStorage.setItem("lang", defaultLang);
    
    // Force sync Yandex internal storage to be inactive but with the correct language
    localStorage.setItem("yt-widget", JSON.stringify({ active: false, lang: defaultLang }));

    localStorage.setItem("language_name", getSelectedlang);
    localStorage.setItem("default_language", default_lang);
    localStorage.setItem("source_language_name", getDefaultlangName);
    localStorage.setItem("target_language_name", getTargetlangName);
    localStorage.setItem("dictionary_id", dict_id);
    localStorage.setItem("gettxt_id", gettxt_id);

    createPopup();
  }

  function getSeoNoticeHtml(context) {
    const seoEnabled = (typeof configData !== 'undefined' && configData.seo_enabled != null)
      ? (configData.seo_enabled === '1' || configData.seo_enabled === true)
      : false;
    const slugEnabled = (typeof configData !== 'undefined' && configData.slug_enabled != null)
      ? (configData.slug_enabled === '1' || configData.slug_enabled === true)
      : false;

    const checkSeo = true;
    const checkSlug = true;

    const seoMissing = checkSeo && !seoEnabled;
    const slugMissing = checkSlug && !slugEnabled;

    if (!seoMissing && !slugMissing) {
      return '';
    }

    const notices = (typeof configData !== 'undefined' && configData.seo_slug_notices) ? configData.seo_slug_notices : {};
    let title = '';
    let message = '';
    let linkText = '';

    if (seoMissing && slugMissing) {
      title = notices.both_disabled_title || 'SEO & slug translation are disabled';
      message = notices.both_disabled || 'Enable SEO and slug translation to include SEO content and URL slugs.';
      linkText = notices.both_enable_link || 'Enable SEO & Slug Translation';
    } else if (seoMissing) {
      title = notices.seo_disabled_title || 'SEO translation is disabled';
      message = notices.seo_disabled || 'Enable SEO translation to include SEO content.';
      linkText = notices.seo_enable_link || 'Enable SEO Translation';
    } else {
      title = notices.slug_disabled_title || 'Slug translation is disabled';
      message = notices.slug_disabled || 'Enable slug translation to include URL slugs.';
      linkText = notices.slug_enable_link || 'Enable Slug Translation';
    }

    const settingsUrl = (typeof configData !== 'undefined' && configData.seo_settings_url)
      ? configData.seo_settings_url
      : ((typeof configData !== 'undefined' && configData.dashboard_url)
        ? configData.dashboard_url + '&tab=seo'
        : '/wp-admin/admin.php?page=translatepress-tpap-dashboard&tab=seo');

    if (context === 'sidebar') {
      if (seoMissing && !slugMissing) {
        title = notices.sidebar_seo_title || 'SEO Translation Disabled';
        message = notices.sidebar_seo_description || 'Enable it to translate SEO content.';
      } else if (slugMissing && !seoMissing) {
        title = notices.sidebar_slug_title || 'Slug Translation Disabled';
        message = notices.sidebar_slug_description || 'Enable it to translate URL slugs.';
      }
      const linkHtml = settingsUrl
        ? '<a href="' + settingsUrl + '" target="_blank" rel="noopener noreferrer" class="tpa-seo-notice-card-link">' +
            linkText + ' &rarr;</a>'
        : '';
      return '<div class="tpa-seo-notice-card">' +
        '<span class="tpa-seo-notice-card-icon" aria-hidden="true">' +
          '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">' +
            '<circle cx="10" cy="10" r="10" fill="#0284c7"/>' +
            '<path d="M10 5a1.25 1.25 0 100 2.5 1.25 1.25 0 000-2.5zm-1 4.25a.75.75 0 011.5 0v5a.75.75 0 01-1.5 0v-5z" fill="#ffffff"/>' +
          '</svg>' +
        '</span>' +
        '<div class="tpa-seo-notice-card-body">' +
          '<div class="tpa-seo-notice-card-title">' + title + '</div>' +
          '<div class="tpa-seo-notice-card-desc">' + message + '</div>' +
          linkHtml +
        '</div>' +
      '</div>';
    }

    const linkHtml = settingsUrl
      ? ' <a href="' + settingsUrl + '" target="_blank" rel="noopener noreferrer" class="tpa-seo-notice-link">' + (notices.enable_link || 'here') + ' &rarr;</a>'
      : '';

    const cls = context ? 'tpa-seo-notice tpa-seo-notice--' + context : 'tpa-seo-notice';

    return '<div class="' + cls + '">' +
      '<span class="tpa-seo-notice-text">* ' + message + '</span>' +
      linkHtml +
    '</div>';
  }

  // integrates auto translator button
  function addAutoTranslatepressBtn(default_lang, getSelectedlang) {
    $("#trp-language-switch").before(
      '<div class="tpa-step-one-heading">' +
        '<div class="tpa-step-two-label">STEP 1</div>' +
        '<h3 class="tpa-step-two-title">Select language</h3>' +
      '</div>'
    );
    $("#trp-next-previous").prevAll().addBack().wrapAll('<div class="tpa-step-one-card"></div>');
    $(".tpa-step-one-card").after(
      '<div class="tpa-step-two-card">' +
        '<div class="tpa-step-two-label">STEP 2</div>' +
        '<h3 class="tpa-step-two-title">Translate this page</h3>' +
        '<p class="tpa-step-two-desc">Automatically translate all plain text strings on the current page.</p>' +
        '<button id="tpa-auto-btn" class="is-disable" disabled><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" style="flex-shrink:0"><path d="m9 3 2.7 6.3L18 12l-6.3 2.7L9 21l-2.7-6.3L0 12l6.3-2.7L9 3Zm10-3 1.5 3.5L24 5l-3.5 1.5L19 10l-1.5-3.5L14 5l3.5-1.5L19 0Zm0 15 1.2 2.8L23 19l-2.8 1.2L19 23l-1.2-2.8L15 19l2.8-1.2L19 15Z"/></svg><span>Auto Translate</span></button>' +
        '<div class="tpa-user-message"></div>' +
        '<div class="tpa-sidebar-seo-notice-wrap" style="display:none;">' + getSeoNoticeHtml('sidebar') + '</div>' +
      '</div>'
    );

    // if (default_lang == getSelectedlang) {
    $("#tpa-auto-btn").removeClass("is-enable");
    $("#tpa-auto-btn").addClass("is-disable");
    $("#tpa-auto-btn").attr('disabled', true);
    $(".tpa-user-message").html('* Change the default language in Step 1 to enable Auto Translate.').show();
    $(".tpa-sidebar-seo-notice-wrap").hide();
    // } else {
    //   $("#tpa-auto-btn").addClass("is-enable");
    //   $("#tpa-auto-btn").removeClass("is-disable");
    // }
  }
  setInterval(enableAutotranslateButton, 200);
  async function enableAutotranslateButton() {
    var default_lang = $("#trp-language-select")
      .find("option:first-child")
      .val();
    var getSelectedlang = $("#trp-language-select").val();

    // Check if language has changed
    if (previousSelectedLang !== null && previousSelectedLang !== getSelectedlang) {
      // Update localStorage with new language values
      updateLanguageStorage();
      // Re-check Chrome AI translator status with new language
      chromeAIStatus = await checkBuiltinAILangStatus('chrome');
      edgeAIStatus = await checkBuiltinAILangStatus('edge');
      updateChromeAIButton();
      updateEdgeAIButton();
    }
    
    // Initialize previousSelectedLang on first run
    if (previousSelectedLang === null) {
      previousSelectedLang = getSelectedlang;
      // Update localStorage on first run
      updateLanguageStorage();
    } else {
      previousSelectedLang = getSelectedlang;
    }

    // Check if the loader is hidden
    var isLoaderHidden = $("#trp-preview-loader").css("display") === "none";
    var isAjaxLoaderHidden = $('#trp-string-saved-ajax-loader').css("display") == "none";
    var newButtonState = default_lang !== getSelectedlang && isLoaderHidden && isAjaxLoaderHidden;

    // Enable or disable the button based on the condition
    if (newButtonState) {
      $("#tpa-auto-btn").addClass("is-enable").removeClass("is-disable");
      $("#tpa-auto-btn").attr('disabled', false);
      $(".tpa-user-message").empty().hide();
      if ($(".tpa-sidebar-seo-notice-wrap").children().length > 0) {
        $(".tpa-sidebar-seo-notice-wrap").show();
      }
    } else {
      $("#tpa-auto-btn").addClass("is-disable").removeClass("is-enable");
      $("#tpa-auto-btn").attr('disabled', true);
      $(".tpa-user-message").html('* Change the default language in Step 1 to enable Auto Translate.').show();
      $(".tpa-sidebar-seo-notice-wrap").hide();
    }
  }

  // create auto translate popup
  function createPopup() {
    openProviderModal();
  }

  function isProviderModalOpen(){
    return $("#tpa-provider-overlay").is(":visible");
  }

  function openProviderModal(){
    const $overlay = $("#tpa-provider-overlay");
    if(!$overlay.length) return;

    $("body").addClass("tpa-provider-modal-open");
    $overlay.css("display", "flex").hide().fadeIn(120);

    const $selected = $overlay.find(".tpa-provider-card.is-selected").first();
    if ($selected.length === 0) {
      const $firstSelectableTranslate = $overlay.find(".tpa-provider-card").filter(function(){
        const $card = $(this);
        if(!isProviderCardSelectable($card)) return false;
        const $action = $card.find('[data-provider-action-slot]').first();
        return $action.find('#tpa_yandex_translate_btn, #tpa_chrome_ai_translate_btn, #tpa_edge_ai_translate_btn').filter(':not(:disabled)').length > 0;
      }).first();
      const $fallbackSelectable = $overlay.find(".tpa-provider-card").filter(function(){
        return isProviderCardSelectable($(this));
      }).first();
      selectProviderCard($firstSelectableTranslate.length ? $firstSelectableTranslate : $fallbackSelectable);
    } else {
      refreshProviderStartButtonState();
    }
  }

  function closeProviderModal(){
    const $overlay = $("#tpa-provider-overlay");
    if(!$overlay.length) return;
    $overlay.fadeOut(120);
    $("body").removeClass("tpa-provider-modal-open");
  }

  function isProviderCardSelectable($card){
    if(!$card || !$card.length) return false;
    const attr = $card.attr('data-provider-selectable');
    if (attr === undefined || attr === null || attr === '') return true;
    return attr === '1' || attr === 'true';
  }

  function setProviderCardSelectable($card, selectable){
    if(!$card || !$card.length) return;
    $card.attr('data-provider-selectable', selectable ? '1' : '0');
    $card.toggleClass('is-disabled', !selectable);
    $card.attr('aria-disabled', selectable ? 'false' : 'true');
    $card.attr('tabindex', selectable ? '0' : '-1');
    if(!selectable){
      $card.removeClass('is-selected').attr('aria-pressed','false');
    }
  }

  function selectProviderCard($card){
    if(!$card || !$card.length) return;
    if(!isProviderCardSelectable($card)) return;
    const $root = $("#tpa-dialog");
    $root.find(".tpa-provider-card").removeClass("is-selected").attr("aria-pressed", "false");
    $card.addClass("is-selected").attr("aria-pressed", "true");
    refreshProviderStartButtonState();
  }

  function getProviderStartTarget($card){
    if(!$card || !$card.length) return null;
    const $action = $card.find('[data-provider-action-slot]').first();
    if(!$action.length) return null;

    const $translateBtn = $action.find('#tpa_yandex_translate_btn, #tpa_chrome_ai_translate_btn, #tpa_edge_ai_translate_btn').filter(':not(:disabled)').first();
    if($translateBtn.length) return { type: 'click', $el: $translateBtn };

    const $configureBtn = $action.find('.tpa-builtin-ai-open-settings:not(:disabled), .tpa-chromeai-disabled-message:not(:disabled)').first();
    if($configureBtn.length) return { type: 'click', $el: $configureBtn };

    const $link = $action.find('a[href]').first();
    if($link.length) return { type: 'href', href: $link.attr('href') };

    return null;
  }

  function refreshProviderStartButtonState(){
    const $start = $("#tpa-provider-start");
    if(!$start.length) return;
    const $selected = $("#tpa-dialog").find(".tpa-provider-card.is-selected").first();
    if ($selected.length && !isProviderCardSelectable($selected)) {
      $start.prop("disabled", true);
      return;
    }
    const target = getProviderStartTarget($selected);
    $start.prop("disabled", !target);
  }

  function startSelectedProvider(){
    const $selected = $("#tpa-dialog").find(".tpa-provider-card.is-selected").first();
    const target = getProviderStartTarget($selected);
    if(!target) return;
    if(target.type === 'click') {
      target.$el.trigger('click');
      return;
    }
    if(target.type === 'href' && target.href) {
      window.open(target.href, '_blank');
    }
  }

  function bindProviderModalEvents(){
    $(document).off('click.tpaProviderModal').on('click.tpaProviderModal', '.tpa-provider-card', function(e){
      const $interactiveTarget = $(e.target).closest('a, button, input, select, textarea');
      if ($interactiveTarget.length && !$interactiveTarget.is(this)) {
        return;
      }
      e.preventDefault();
      selectProviderCard($(this));
    });
    $(document).off('keydown.tpaProviderModal').on('keydown.tpaProviderModal', '.tpa-provider-card', function(e){
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectProviderCard($(this));
      }
    });
    $(document).off('click.tpaProviderModalStart').on('click.tpaProviderModalStart', '#tpa-provider-start', function(){
      startSelectedProvider();
    });
    $(document).off('click.tpaProviderModalOverlay').on('click.tpaProviderModalOverlay', '#tpa-provider-overlay', function(e){
      if (e.target && e.target.id === 'tpa-provider-overlay') {
        closeProviderModal();
      }
    });
    $(document).off('click.tpaProviderModalClose').on('click.tpaProviderModalClose', '.tpa-provider-close', function(){
      closeProviderModal();
    });
    $(document).off('keydown.tpaProviderModalEsc').on('keydown.tpaProviderModalEsc', function(e){
      if (e.key === 'Escape' && isProviderModalOpen()) {
        closeProviderModal();
      }
    });
  }

  //load strings in popup table
  function printStringsInPopup(jsonObj, type, group, idss) {
    $(".notice-container.notice.inline.notice-warning").remove();
    $(".string_container").show();
    $(".choose-lang").show();
    $(".save_it").show();
    var $rows = [];
    var totalTChars = 0;
    var index = 1;
    if (jsonObj) {
      for (const key in jsonObj) {
        if (jsonObj.hasOwnProperty(key)) {

          const element = jsonObj[key];

          if (element.source != "") {

            if (type === "yandex" || type === "chrome-ai-translator") {

              var $tr = $("<tr>").attr("id", String(key));
              $tr.append($("<td>").text(index));
              $tr.append(
                $("<td>")
                  .addClass("notranslate source")
                  .attr("data-group", group[key] ?? "")
                  .attr("data-db-id", idss[key] ?? "")
                  .text(element ?? "")
              );

            } else {

              if (key > 2500) {
                break;
              }

              var $tr = $("<tr>").attr("id", String(key));
              $tr.append($("<td>").text(index));
              $tr.append(
                $("<td>")
                  .addClass("notranslate source")
                  .attr("data-group", group[key] ?? "")
                  .attr("data-db-id", idss[key] ?? "")
                  .text(element ?? "")
              );
            }

            if (type === "yandex" || type === "chrome-ai-translator") {

              $tr.append(
                $("<td>")
                  .addClass("target translate")
                  .attr("translate", "yes")
                  .text(element ?? "")
              );
              $rows.push($tr);

            } else {

              $tr.append($("<td>").addClass("target translate"));
              $rows.push($tr);
            }

            index++;
            totalTChars += element.length;
          }
        }
      }

      $(".tpa-stats").each(function () {
        $(this).find(".totalChars").text(totalTChars);
      });
    }

    $(`#${type}_tpap_string_tbl_body`).empty().append($rows);
  }

  // When the user clicks anywhere outside of the modal, close it
  function isYandexModal($modal) {
    return $modal && $modal.length && ($modal.is("#tpa_yandex_model") || $modal.hasClass("yandex-widget-container"));
  }

  $(window).on("click", function (event) {
    if ($(event.target).hasClass("tpa_custom_model")) {
        const $modal = $(event.target);
        if (isYandexModal($modal)) {
            destroyYandexTranslator();
        }
        $modal.fadeOut("slow");
    }
  });

  $(document).on("click", ".tpa_custom_model .close", function () {
      const $modal = $(this).closest(".tpa_custom_model");
      if (isYandexModal($modal)) {
        destroyYandexTranslator();
      }
      $modal.fadeOut("slow");
      location.reload();
  });

  $(document).on("click", ".tpa_custom_model .tpa-modern-close", function () {
      const $modal = $(this).closest(".tpa_custom_model");
      if (isYandexModal($modal)) {
        destroyYandexTranslator();
      }
      $modal.fadeOut("slow");
      location.reload();
  });

  $(document).on("click", ".tpa_custom_model .notice-dismiss", function () {
      $(".notice.inline.notice-info.is-dismissible").fadeOut("slow");
  });

  // When the user clicks Yandex button, open the modal

  function destroyYandexTranslator() {
    console.log('destroyYandexTranslator');
    if (typeof window.tpaDestroyYandexTranslation === 'function') {
        window.tpaDestroyYandexTranslation();
    } else {
        $(document).trigger('tpa:yandex-cancel');
    }
    $('.yt-button__icon.yt-button__icon_type_right').trigger('click');
    $('.yandex-widget-container').find('.string_container').scrollTop(0);

    const progressContainer = $('.yandex-widget-container').find('.my_translate_progress');
    progressContainer.hide();
    progressContainer.find('.progress-wrapper').hide();
    progressContainer.find('#myProgressBar').css('width', '0');
    progressContainer.find('#progressText').text('0%');
}

  function onYandexTranslateClick() {
    var tr_type = "yandex";
    const targetName = localStorage.getItem("target_language_name");
    $(".tpa-preloader-wrap").show();
    $("#tpa-notice-check").hide();
    $(".modal-body").hide();
    $(".yandex-widget-container").find(".my_translate_progress").hide();
    $(".yandex-widget-container").find(".progress-wrapper").hide();
    $(".yandex-widget-container").find("#myProgressBar").css("width", "0%");
    $(".yandex-widget-container").find("#progressText").text("0%");
    $(".yandex-widget-container").find(".translator-widget, .string_container, .notice-container, .notice-info, .is-dismissible").hide();
    
    //Add translate attribute with html tag
    $("html").attr("translate", "no");
    $(".save_it").prop("disabled", true);
    $(".tpa-stats").css("display", "none");
    var default_code = localStorage.getItem("language_code");
    if($(".string_container").find(".yandex-translation-info").length === 0) {
      $('<div/>',{ class:'yandex-translation-info' }).text( `Translating Strings into ${targetName} Using Yandex Translator.` ).prependTo('.string_container');
    }
    var arr = [
      "ki","en","pl","af","jv","no","am","ar","az","ba","be","bg","bn","bs","ca","ceb","cs","cy","da","de","el","en","eo","es","et","eu","fa","fi","fr","ga","gd","gl","gu","he","hi","hr","ht","hu","hy","id","is","it","ja","jv","ka","kk","km","kn","ko","ky","la","lb","lo","lt","lv","mg","mhr","mi","mk","ml","mn","mr","mrj","ms","mt","my","ne","nl","no","pa","pap","pl","pt","ro","ru","si","sk","sl","sq","sr","su","sv","sw","ta","te","tg","th","tl","tr","tt","udm","uk","ur","uz","vi","xh","yi","zh",
    ];
    if (arr.includes(default_code)) {
      addStringsInModal(tr_type);
    } else {
      const $modal = $(`#tpa_${tr_type}_model`);
      $modal.find(".tpa-preloader-wrap").hide();
      // modal-body is hidden at the start of the flow; show it so the warning is visible.
      $modal.find(".modal-body").show();
      // keep the widget/table hidden, only show the notice message
      $modal.find(".notice-container")
        .addClass("notice inline notice-warning tpa-modern-alert tpa-modern-alert not-supported")
        .show()
        .html("Yandex Automatic Translator Does not support this language.");
    }

    //show yandex pop-up
    var style1 = {};
    $("#tpa_yandex_translate_btn").css(style1);
    closeProviderModal();
    $(".yandex-widget-container").css("display", "flex").hide().fadeIn("slow", function() {
        $(document).trigger('tpa_yandex_modal_open');
    });
  }
  
  function onBuiltinAITranslateClick(provider = 'chrome'){
    const buttonId = provider === 'edge' ? '#tpa_edge_ai_translate_btn' : '#tpa_chrome_ai_translate_btn';
    var tr_type = $(buttonId).attr("data-translate-engen");
    $(".tpa-preloader-wrap").show();
    $("#tpa-notice-check").hide();
    $(".modal-body").hide();
    $(".chrome-ai-translator-container").find(".my_translate_progress").hide();
    $(".chrome-ai-translator-container").find(".progress-wrapper").hide();
    $(".chrome-ai-translator-container").find("#myProgressBar").css("width", "0%");
    $(".chrome-ai-translator-container").find("#progressText").text("0%");
    $(".chrome-ai-translator-container").find(".translator-widget, .string_container, .notice-container, .notice-info, .is-dismissible").hide();

    $(".save_it").prop("disabled", true);
    $(".tpa-stats").css("display", "none");
    var default_code = localStorage.getItem("language_code");
    var arr = ['en', 'pl', 'af', 'jv', 'no', 'am', 'ar', 'az', 'ba', 'be', 'bg', 'bn', 'bs', 'ca', 'ceb', 'cs', 'cy', 'da', 'de', 'el', 'en', 'eo', 'es', 'et', 'eu', 'fa', 'fi', 'fr', 'ga', 'gd', 'gl', 'gu', 'he', 'hi', 'hr', 'ht', 'hu', 'hy', 'id', 'is', 'it', 'ja', 'jv', 'ka', 'kk', 'km', 'kn', 'ko', 'ky', 'la', 'lb', 'lo', 'lt', 'lv', 'mg', 'mhr', 'mi', 'mk', 'ml', 'mn', 'mr', 'mrj', 'ms', 'mt', 'my', 'ne', 'nl', 'no', 'pa', 'pap', 'pl', 'pt', 'ro', 'ru', 'si', 'sk', 'sl', 'sq', 'sr', 'su', 'sv', 'sw', 'ta', 'te', 'tg', 'th', 'tl', 'tr', 'tt', 'udm', 'uk', 'ur', 'uz', 'vi', 'xh', 'yi', 'zh'];
    if (arr.includes(default_code)) {
      addStringsInModal(tr_type, default_code);
    }else {
      const details = getLanguageNotSupportedDetails(provider, provider === 'edge' ? edgeAIStatus : chromeAIStatus);
      const docsLink = details.url
        ? ` <a href="${escapeHtmlAttr(details.url)}" target="_blank" rel="noopener noreferrer">View supported languages</a>`
        : '';
      $(".chrome-ai-translator-container").find(".tpa-preloader-wrap").hide();
      $(".chrome-ai-translator-container").find(".notice-container")
        .addClass("notice inline notice-warning")
        .show()
        .html(escapeHtml(details.message) + docsLink);
    }
    closeProviderModal();
    $(".chrome-ai-translator-container").css("display", "flex").hide().fadeIn("slow");
  }

function addStringsInModal(tr_type, default_code){
    var language_code = localStorage.getItem("language_name");
    var default_lang = localStorage.getItem("default_language");
    var current_page_db_id = localStorage.getItem("dictionary_id");
    var gettxt_id = localStorage.getItem("gettxt_id");
    var request_data = {
      action: "tpa_get_strings",
      data: language_code,
      dictionary_id: current_page_db_id,
      gettxt_id: gettxt_id,
      default_lang: default_lang,
      _ajax_nonce: nonce,
    };
    $.ajax({
      type: "POST",
      url: ajaxUrl,
      dataType: "json",
      data: request_data,
      success: function (response) {
        var plainStrArr = response;
        var strings = new Array();
        var group = new Array();
        var idss = new Array();
        var i = 0;
        plainStrArr.forEach(function (entry) {
          strings[i] = entry.strings;
          group[i] = entry.data_group;
          idss[i] = entry.database_ids;
          i++;
        });
        if (plainStrArr.length > 0) {
          const $modal = $(`#tpa_${tr_type}_model`);
          $modal.find(".tpa-preloader-wrap").hide();
          $modal.find("#tpa-notice-check").show();
          $modal.find(".modal-body").show();
          $modal.find(".notice-info").show();
          $modal.find(".translator-widget, .choose-lang, .string_container").show();
          $modal.find(".my_translate_progress").hide();
          $modal.find(".progress-wrapper").hide();
          $modal.find("#myProgressBar").css("width", "0%");
          $modal.find("#progressText").text("0%");
          if (tr_type === "yandex") {
            $("html").attr("translate", "no");
          }
          printStringsInPopup(strings, tr_type, group, idss);
          if (tr_type === "yandex") {
            // Start Yandex translation only after rows are rendered to avoid
            // races where progress UI is hidden while translation is active.
            $(document).trigger('tpa:yandex-start');
            setTimeout(function() {
              $("#ytWidget .yt-button_type_left").trigger("click");
            }, 1000);
          }
          if(tr_type === "chrome-ai-translator"){
            tpaChromeAiInit();
            setTimeout(function() {
              $(".chrome_ai_translator_btn").trigger("click");
            }, 1000);
          }
        } else {
          const $modal = $(`#tpa_${tr_type}_model`);
          $modal.find(".tpa-preloader-wrap").hide();
          $modal.find('.modal-body .translator-widget, .notice-info, .is-dismissible').hide();
          $modal.find(".modal-body").show();
          if ($modal.find(".notice-container").length > 0) {
            $modal.find(".notice-container")
              .addClass("notice inline notice-warning")
              .show()
              .html("There is no plain string available for translations.");
          } else {
            $modal.find(".modal-content").append("<div class='notice-container'></div>");
            $modal.find(".notice-container")
              .addClass("notice inline notice-warning")
              .show()
              .html("There is no plain string available for translations.");
          }
          $modal.find(".string_container, .choose-lang, .save_it, .notice-info, .is-dismissible").hide();
        }
      },
      error: function () {
        const $modal = $(`#tpa_${tr_type}_model`);
        const errorMessage = "Failed to load strings. Please refresh the page and try again.";

        $modal.find(".tpa-preloader-wrap").hide();
        $modal.find(".modal-body .translator-widget, .notice-info, .is-dismissible").hide();
        $modal.find(".modal-body").show();

        if ($modal.find(".notice-container").length === 0) {
          $modal.find(".modal-content").append($("<div>", { class: "notice-container" }));
        }
        $modal.find(".notice-container")
          .addClass("notice inline notice-warning tpa-modern-alert")
          .show()
          .html(errorMessage);

        $modal.find(".string_container, .choose-lang, .save_it, .notice-info, .is-dismissible").hide();
      }
    });
  }

  //Save strings translation
  function onSaveClick() {
    var translatedObj = [];
    var updatedataObj = [];
    let totalCharacterCount = 0;
    let totalWordCount = 0;
    let totalTranslationTime = localStorage.getItem("total_translation_time");
    const yandexTranslationTime = $(".yandex-widget-container").data("translation-time");
    if ((!totalTranslationTime || totalTranslationTime === "null") && yandexTranslationTime) {
      totalTranslationTime = String(yandexTranslationTime);
    }
    const timeTakenSeconds = Math.ceil(parseFloat(totalTranslationTime) || 0);
    $("#stringTemplate tbody tr").each(function (index) {
        var provider = $(this).closest('#stringTemplate').data("widget");
        // Get the source text from the current tr
        var sourceText = $(this).find("td.source").text().trim();

        // Calculate the word count
        var sourceWordCount = sourceText ? sourceText.trim().split(/\s+/).filter(word => /[^\p{L}\p{N}]/.test(word)).length : 0; // Split by whitespace

        // Calculate the character count
        var sourceCharacterCount = sourceText.length;
        totalCharacterCount += sourceCharacterCount;
        totalWordCount += sourceWordCount;
        var index = $(this).find("td.source").text();
        var source = $(this).find("td.source").text();
        var target = $(this).find("td.target").text();
        var type = $(this).find("td.source").data("group");
        var db_id = $(this).find("td.source").data("db-id");
        var language_code = localStorage.getItem("language_name");
        var default_lang = localStorage.getItem("default_language");
        var date = new Date().toISOString();
        post_id = extradata["post_id"];
        translatedObj.push({
          original: source,
          translated: target,
          data_group: type,
          language_code: language_code,
          id: db_id,
          status: "2",
          default_lang: default_lang,
        });
        updatedataObj = {
            'language_code': language_code,
            'default_lang': default_lang,
            'provider' : provider,
            'timeTaken' : timeTakenSeconds,
            'totalWordCount' : totalWordCount,
            'totalCharacterCount' : totalCharacterCount,
            'date' : date,
            'post_id' : post_id
          };
    });
    var data = {
      action: "tpa_save_translations",
      data: JSON.stringify(translatedObj),
      _ajax_nonce: nonce,
    };
    // Close merge translation function
    jQuery.post(ajaxUrl, data, function (response) {
      var updateData = {
        'action': 'tpa_update_translate_data',
        'data': JSON.stringify(updatedataObj),
        '_ajax_nonce': nonce,
      };

      jQuery.post(ajaxUrl, updateData, function (updateResponse) {
        if (updateResponse.success) {
            console.log("Translation metadata saved successfully.");
            localStorage.removeItem("total_translation_time");
            $(".yandex-widget-container").removeData("translation-time");
        }
        $(".tpa_custom_model").fadeOut("slow");
        location.reload();
      }).fail(function () {
        $(".tpa_custom_model").fadeOut("slow");
        location.reload();
      });
  });
  }

  function settingsModel() {
    const icons = {
        yandex: extradata['yt_preview'],
        openai: extradata['openai_preview'],
        gemini: extradata['gemini_preview'],
        anthropic: extradata['anthropic_preview'],
        google: extradata['gt_preview'],
        chrome: extradata['chrome_preview'],
        edge: extradata['edge_preview'],
        docs: extradata['document_preview'],
        error: extradata['error_preview']
    };

    const url = 'https://docs.coolplugins.net/docs/automatic-translate-addon-for-translatepress-pro/';
    const getGTProLink = "https://coolplugins.net/product/automatic-translate-addon-for-translatepress-pro/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=get_pro&utm_content=popup_";

    const TPA_IMG = (key) => icons[key];
    const DOC_ICON = `<img src="${TPA_IMG('docs')}" width="20" alt="Docs">`;

    // Get provider states from saved settings (extradata) - default to enabled if not set
    const isYandexEnabled = typeof extradata !== 'undefined' && extradata.provider_yandex_enabled ? extradata.provider_yandex_enabled === '1' : true;
    const isChromeEnabled = typeof extradata !== 'undefined' && extradata.provider_chrome_enabled ? extradata.provider_chrome_enabled === '1' : true;
    const isEdgeEnabled = typeof extradata !== 'undefined' && extradata.provider_edge_enabled ? extradata.provider_edge_enabled === '1' : true;
    const visibleBuiltinProviders = getVisibleBuiltinAIProviders();

    function buildBuiltinAIRow(provider) {
      const isEdge = provider === 'edge';
      const providerStatus = isEdge ? edgeAIStatus : chromeAIStatus;
      const providerEnabled = isEdge ? isEdgeEnabled : isChromeEnabled;
      const hasConfigError = isEdge ? hasEdgeConfigurationError() : hasChromeConfigurationError();
      const providerName = isEdge ? 'Edge Built-in AI' : 'Chrome Built-in AI';
      const providerIcon = isEdge ? 'edge' : 'chrome';
      const infoUrl = isEdge
        ? 'https://microsoftedge.github.io/Demos/built-in-ai/playgrounds/translator-api/'
        : 'https://developer.chrome.com/docs/ai/translator-api';
      const docSlug = isEdge ? 'popup_edge' : 'popup_chrome';
      const docUrlBase = isEdge 
        ? 'https://docs.coolplugins.net/doc/microsoft-edge-ai-for-translatepress/'
        : `${url}how-to-translate-your-website-content-automatically-via-chrome-ai/`;

      return {
        key: provider,
        name: providerName,
        icon: providerIcon,
        info: infoUrl,
        btn: isBuiltinAILangReady(providerStatus)
          ? `<button id="tpa_${provider}_ai_translate_btn" class="tpa-provider-btn translate" data-translate-engen="chrome-ai-translator" data-builtin-ai-provider="${provider}">Translate</button>`
          : (hasConfigError
            ? getBuiltinAIConfigureButton(provider)
            : (isLanguageUnsupported(localStorage.getItem("page_lang"), localStorage.getItem("language_code"), provider)
              ? getLanguageNotSupportedButton(provider, providerStatus)
              : getBuiltinAIConfigureButton(provider))),
        doc: `${docUrlBase}?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=docs&utm_content=${docSlug}`,
        enabled: providerEnabled && visibleBuiltinProviders.includes(provider),
        selectable: isBuiltinAILangReady(providerStatus),
        cta: isBuiltinAILangReady(providerStatus)
          ? ''
          : (hasConfigError
            ? `<button type="button" class="tpa-provider-cta-btn tpa-provider-cta-btn--danger tpa-builtin-ai-open-settings" data-builtin-ai-provider="${provider}">Configure</button>`
            : (isLanguageUnsupported(localStorage.getItem("page_lang"), localStorage.getItem("language_code"), provider)
              ? getLanguageNotSupportedCta(provider, providerStatus)
              : `<button type="button" class="tpa-provider-cta-btn tpa-provider-cta-btn--danger tpa-builtin-ai-open-settings" data-builtin-ai-provider="${provider}">Configure</button>`))
      };
    }

    const allRows = [
        {
            key: 'yandex',
            name: 'Yandex Translate',
            icon: 'yandex',
            info: 'https://translate.yandex.com/',
            btn: `<button id="tpa_yandex_translate_btn" class="tpa-provider-btn translate">Translate</button>`,
            doc: `${url}how-to-translate-your-website-content-automatically-via-yandex/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=docs&utm_content=popup_yandex`,
            enabled: isYandexEnabled,
            selectable: true,
            cta: ''
        },
        buildBuiltinAIRow('chrome'),
        buildBuiltinAIRow('edge'),
        {
          key: 'google',
          name: 'Google Translate',
          icon: 'google',
          info: 'https://translate.google.com/',
          btn: `<a href="${getGTProLink}google" target="_blank">
                  <button id="tpa_google_translate_btn" class="tpa-provider-btn error">
                      <img src="${TPA_IMG('error')}" width="16" style="vertical-align:middle; margin-right:5px;" alt="Pro"> Buy Pro
                  </button>
                </a>`,
          doc: `${url}how-to-translate-your-website-content-automatically-via-google/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=docs&utm_content=popup_google`,
          enabled: true, // Google Translate is always shown (Pro feature)
          selectable: false,
          cta: `<a href="${getGTProLink}google" target="_blank" rel="noopener noreferrer" class="tpa-provider-cta-btn tpa-provider-cta-btn--warning">Buy Pro</a>`
        },
        {
          key: 'openai',
          name: 'OpenAI Translate',
          icon: 'openai',
          info: 'https://openai.com/',
          btn: `<a href="${getGTProLink}openai" target="_blank">
                  <button id="tpa_google_translate_btn" class="tpa-provider-btn error">
                      <img src="${TPA_IMG('error')}" width="16" style="vertical-align:middle; margin-right:5px;" alt="Pro"> Buy Pro
                  </button>
                </a>`,
          doc: `${url}generate-open-ai-api-key-translatepress/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=docs&utm_content=popup_openai`,
          enabled: true, // OpenAI Translate is always shown (Pro feature)
          selectable: false,
          cta: `<a href="${getGTProLink}openai" target="_blank" rel="noopener noreferrer" class="tpa-provider-cta-btn tpa-provider-cta-btn--warning">Buy Pro</a>`
        },
        {
          key: 'gemini',
          name: 'Google Gemini Translate',
          icon: 'gemini',
          info: 'https://gemini.google.com/',
          btn: `<a href="${getGTProLink}gemini" target="_blank">
                  <button id="tpa_google_translate_btn" class="tpa-provider-btn error">
                      <img src="${TPA_IMG('error')}" width="16" style="vertical-align:middle; margin-right:5px;" alt="Pro"> Buy Pro
                  </button>
                </a>`,
          doc: `${url}generate-google-gemini-ai-api-key-translatepress/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=docs&utm_content=popup_gemini`,
          enabled: true, // Google Gemini Translate is always shown (Pro feature)
          selectable: false,
          cta: `<a href="${getGTProLink}gemini" target="_blank" rel="noopener noreferrer" class="tpa-provider-cta-btn tpa-provider-cta-btn--warning">Buy Pro</a>`
        },
        {
          key: 'anthropic',
          name: 'Anthropic Translate',
          icon: 'anthropic',
          info: 'https://www.anthropic.com/',
          btn: `<a href="${getGTProLink}anthropic" target="_blank">
                  <button id="tpa_google_translate_btn" class="tpa-provider-btn error">
                      <img src="${TPA_IMG('error')}" width="16" style="vertical-align:middle; margin-right:5px;" alt="Pro"> Buy Pro
                  </button>
                </a>`,
          doc: `${url}generate-anthropic-ai-api-key-translatepress/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=docs&utm_content=popup_anthropic`,
          enabled: true, // Anthropic Translate is always shown (Pro feature)
          selectable: false,
          cta: `<a href="${getGTProLink}anthropic" target="_blank" rel="noopener noreferrer" class="tpa-provider-cta-btn tpa-provider-cta-btn--warning">Buy Pro</a>`
        },
    ];

    // Filter rows based on saved provider states - only show enabled providers
    const rows = allRows.filter(row => row.enabled);

    const DOC_ICON_IMG = `<img src="${TPA_IMG('docs')}" width="10" alt="Docs">`;

    const cardsHTML = rows.map(row => `
      <div class="tpa-provider-card ${row.selectable === false ? 'is-disabled' : ''}" data-provider-key="${row.key}" tabindex="${row.selectable === false ? '-1' : '0'}" role="button" aria-pressed="false" aria-disabled="${row.selectable === false ? 'true' : 'false'}" data-provider-selectable="${row.selectable === false ? '0' : '1'}">
        <span class="tpa-provider-card-top">
          <span class="tpa-provider-card-logo">
            <a href="${row.info}" target="_blank" class="tpa-provider-card-info" aria-label="${row.name} info">
              <img src="${TPA_IMG(row.icon)}" class="tpa-provider-card-icon" alt="${row.name}">
            </a>
            <span class="tpa-provider-card-title">${row.name}</span>
          </span>
          <span class="tpa-provider-card-check" aria-hidden="true"></span>
        </span>
        <span class="tpa-provider-card-footer">
          <a href="${row.doc}" target="_blank" class="tpa-provider-card-docs">${DOC_ICON_IMG} Docs</a>
          <span class="tpa-provider-card-cta" data-provider-cta-slot>${row.cta || ''}</span>
          <span class="tpa-provider-card-action" data-provider-action-slot>${row.btn}</span>
        </span>
      </div>
    `).join('');

    const overlayHTML = `
      <div class="tpa-provider-overlay ${rtlClass || ''}" id="tpa-provider-overlay" style="display:none;">
        <div class="tpa-provider-modal" id="tpa-dialog" role="dialog" aria-modal="true" aria-label="Select Translation Engine">
          <button type="button" class="tpa-provider-close" aria-label="Close"></button>
          <div class="tpa-provider-header">
            <div class="tpa-provider-step">STEP 3 OF 4</div>
            <h2 class="tpa-provider-title">Select Translation Engine</h2>
            <p class="tpa-provider-subtitle">Choose the translation provider you want to use for this translation batch.</p>
          </div>
          <div class="tpa-provider-grid">
            ${cardsHTML}
          </div>
          <div class="tpa-provider-footer">
            <div class="tpa-modal-seo-notice-wrap">${getSeoNoticeHtml('popup')}</div>
            <button type="button" class="tpa-provider-footer-btn tpa-provider-start" id="tpa-provider-start" disabled>Start Translation</button>
          </div>
        </div>
      </div>
    `;

    $("#tpa-provider-overlay").remove();
    $("#tpa-dialog").remove();
    $("body").append(overlayHTML);
    bindProviderModalEvents();
    
    ['chrome', 'edge'].forEach(function(provider) {
      const providerStatus = provider === 'edge' ? edgeAIStatus : chromeAIStatus;
      const hasConfigError = provider === 'edge' ? hasEdgeConfigurationError() : hasChromeConfigurationError();
      if (!isBuiltinAILangReady(providerStatus) && !hasConfigError && !isLanguageUnsupported(localStorage.getItem("page_lang"), localStorage.getItem("language_code"), provider)) {
        (async function(currentProvider) {
          const sourceLanguage = localStorage.getItem("page_lang");
          const targetLanguage = localStorage.getItem("language_code");
          const packRequired = await isLanguagePackRequired(sourceLanguage, targetLanguage, currentProvider);
          const $providerCard = $('#tpa-dialog').find('.tpa-provider-card[data-provider-key="' + currentProvider + '"]').first();

          if ($providerCard.length > 0) {
            const $actionSlot = $providerCard.find('[data-provider-action-slot]').first();
            const $ctaSlot = $providerCard.find('[data-provider-cta-slot]').first();

            if (packRequired) {
              $actionSlot.html(getBuiltinAIConfigureButton(currentProvider));
              setProviderCardSelectable($providerCard, false);
            } else {
              $actionSlot.html(getLanguageNotSupportedButton(currentProvider, providerStatus));
              if ($ctaSlot.length) {
                $ctaSlot.html(getLanguageNotSupportedCta(currentProvider, providerStatus));
              }
              setProviderCardSelectable($providerCard, false);
            }
            refreshProviderStartButtonState();
          }
        })(provider);
      }
    });
  }

  // modal to show strings
  function createStringsModal(widgetType) {
    // Set wrapper, header, and body classes based on widgetType
    let { wrapperCls, headerCls, bodyCls, footerCls } =
      getWidgetClasses(widgetType);
    let modelHTML = `
        <div id="tpa_${widgetType}_model" class="modal tpa_custom_model ${wrapperCls} ${rtlClass}">
                <div class="modal-content">
                    <input type="hidden" id="project_id"> 
                    ${modelHeaderHTML(widgetType, headerCls)}   
                    ${modelBodyHTML(widgetType, bodyCls)}   
                    ${modelFooterHTML(widgetType, footerCls)}   
            </div></div>`;

    $("body").append(modelHTML);
  }

  // Get widget classes based on widgetType
  function getWidgetClasses(widgetType) {
    let wrapperCls = "";
    let headerCls = "";
    let bodyCls = "";
    let footerCls = "";
    switch (widgetType) {
      case "yandex":
        wrapperCls = "yandex-widget-container";
        headerCls = "yandex-widget-header";
        bodyCls = "yandex-widget-body";
        footerCls = "yandex-widget-footer";

        break;
      case "chrome-ai-translator":
        wrapperCls = "chrome-ai-translator chrome-ai-translator-container chrome-ai-translator-modal";
        headerCls = "chrome-ai-translator-header";
        bodyCls = "chrome-ai-translator-body";
        footerCls = "chrome-ai-translator-footer";
        break;
      default:
        // Default class if widgetType doesn't match any case
        wrapperCls = "yandex-widget-container";
        headerCls = "yandex-widget-header";
        bodyCls = "yandex-widget-body";
        footerCls = "yandex-widget-footer";
        break;
    }
    return { wrapperCls, headerCls, bodyCls, footerCls };
  }

  function modelHeaderHTML(widgetType, headerCls) {
    const HTML = `
    <div class="tpa-modern-header modal-header ${headerCls}">
      <div class="tpa-modern-header-top">
        <div class="tpa-modern-step">STEP 4 OF 4</div>
        <button type="button" class="tpa-modern-close" aria-label="Close"></button>
      </div>
      <h2 class="notranslate tpa-modern-title">Start Automatic Translation Process</h2>
    </div>

    <div class="tpa-modern-alert tpa-modern-alert--warning notice inline notice-info is-dismissible" id="tpa-notice-check" style="display:none">
      <div class="tpa-modern-alert-body">
        ⚠️ Machine translations are not 100% correct. Please verify strings before using on production website.
      </div>
      <button type="button" class="tpa-modern-alert-close notice-dismiss" aria-label="Dismiss"></button>
    </div>

    <div class="tpa-preloader-wrap">
      <div class="ph-item">
        <div class="ph-col-12">
          <div class="ph-row">
            <div class="ph-col-6 big"></div>
            <div class="ph-col-4 big"></div>
            <div class="ph-col-2 big"></div>
            <div class="ph-col-4"></div>
            <div class="ph-col-8"></div>
            <div class="ph-col-6"></div>
            <div class="ph-col-6"></div>
            <div class="ph-col-12"></div>
            <div class="ph-col-4"></div>
            <div class="ph-col-8"></div>
            <div class="ph-col-6"></div>
            <div class="ph-col-6"></div>
            <div class="ph-col-12"></div>
            <div class="ph-col-4"></div>
            <div class="ph-col-8"></div>
            <div class="ph-col-6"></div>
            <div class="ph-col-6"></div>
            <div class="ph-col-12"></div>
            <div class="ph-col-6 big"></div>
            <div class="ph-col-4 big"></div>
            <div class="ph-col-2 big"></div>
          </div>
        </div>
      </div>
    </div>`;
    return HTML;
  }

  function modelBodyHTML(widgetType, bodyCls) {
    const HTML = `
        <div class="modal-body  ${bodyCls}">
          <div class="my_translate_progress">
            <div class="my_translate_progress_content">
            Automatic translation is in progress....<br/>
            It will take a few minutes, enjoy ☕ coffee in this time!<br/><br/>
              <div class="progress-wrapper">
                <div class="progress-container">
                  <div class="progress-bar" id="myProgressBar">
                    <span id="progressText">0%</span>
                </div>
              </div>
            </div>
            </div>
          </div>
            ${translatorWidget(widgetType)}
            <div class="string_container">
                <table class="scrolldown tpa-stringTemplate" id="stringTemplate" data-widget = "${widgetType}">
                    <thead>
                        <th class="notranslate">S.No</th>
                        <th class="notranslate">Source Text</th>
                        <th class="notranslate">Translation</th>
                    </thead>
                    <tbody id="${widgetType}_tpap_string_tbl_body">
                    </tbody>
                </table>
            </div>
            <div class="notice-container"></div>
        </div>`;
    return HTML;
  }

  function modelFooterHTML(widgetType, footerCls) {
    const HTML = `
    <div class="modal-footer ${footerCls}">
      <div class="tpa-modern-footer">
        <div class="tpa-modern-alert tpa-modern-alert--info tpa-stats" style="display:none">
          <div class="tpa-modern-alert-icon" aria-hidden="true">i</div>
          <div class="tpa-modern-alert-body">
            <strong>Wahooo!</strong> You have saved your valuable time via auto translating
            <strong class="totalChars"></strong> characters using
            <a href="https://wordpress.org/plugins/automatic-translate-addon-for-translatepress/#reviews" target="_new">
              AI Translation For TranslatePress
            </a>.
          </div>
        </div>
        <div class="save_btn_cont">
            <button class="notranslate save_it button button-primary tpa-modern-primary" disabled="true">
                Merge Translation
            </button>
        </div>
      </div>
    </div>`;
    return HTML;
  }

  function translatorWidget(widgetType) {
    if (widgetType === "yandex") {
      return ` <div id="ytWidget" style="display:none"></div>`;
    } else if (widgetType === 'chrome-ai-translator'){
      return `
      <div class="translator-widget ${widgetType}">
        <h3 class="choose-lang">Translate Using ${typeof ChromeAiTranslator !== 'undefined' ? ChromeAiTranslator.browserName() : 'Chrome'} AI Translator <span class="dashicons-before dashicons-translation"></span></h3>
        <div id="chrome_ai_translator_element"></div>
      </div>`
    } else {
      return ""; // Return an empty string for non-yandex widget types
    }
  }

  //This function is used to get language code
  function tpa_language_code(getSelectedlang) {
    var response = getSelectedlang.substring(0, 3);
    var default_code = "";
    var sbstr = getSelectedlang.substring(0, 3);
    if (sbstr == "nb_") {
      default_code = "no";
    } else if (sbstr == "azb") {
      default_code = "azb";
    } else if (sbstr == "arg") {
      default_code = "arg";
    } else {
      default_code = getSelectedlang.substring(0, 2);
    }
    return default_code;
  }

function initializeClipboard() {
    if (typeof ChromeAiTranslator !== 'undefined' && ChromeAiTranslator.initializeClipboard) {
      ChromeAiTranslator.initializeClipboard();
    }
  }

  // oninit
  $(document).ready(function () {
    initialize();
  });
})(window, jQuery);
