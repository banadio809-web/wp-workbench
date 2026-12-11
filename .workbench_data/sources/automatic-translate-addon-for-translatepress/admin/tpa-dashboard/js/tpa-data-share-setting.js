jQuery(function($) {
    /* =========================
     * Terms show / hide
     * ========================= */
    const $termsLink = $('.tpa-see-terms');
    const $termsBox = $('#termsBox');

    $termsLink.on('click', function(e) {
        e.preventDefault();
        const isVisible = $termsBox.toggle().is(':visible');
        $(this).html(isVisible ? '[Hide terms]' : '[See terms]');
    });

    /* =========================
     * Plugin install button
     * ========================= */
     $(document).on('click', '.tpa-install-plugin', function (e) {

        e.preventDefault();
    
        let button   = $(this);
        let $wrapper = button.closest('.tpa-dashboard-addon-l');
        let slug     = button.data('slug');
        const originalText = button.text().trim();
        
        // Determine action based on button text
        let action = 'install';
        if (originalText.toLowerCase() === 'activate' || originalText.toLowerCase().includes('activate')) {
            action = 'activate';
        }

        let nonce = action === 'activate'
            ? button.attr('data-nonce-activate')
            : button.attr('data-nonce-install');
    
        $wrapper.find('.tpa-install-message').empty();
    
        if (!slug || !nonce || typeof ajaxurl === 'undefined') {
            $wrapper.find('.tpa-install-message')
                .text(tpaDashboard.strings.missingData);
            return;
        }
    
        // Show appropriate loading text based on action
        button.text(action === 'activate' ? 'Activating...' : 'Installing...');
        $('.tpa-install-plugin').prop('disabled', true);
    
        $.post(ajaxurl, {
            action: 'tpa_install_plugin',
            slug: slug,
            plugin_action: action,
            _wpnonce: nonce
        })
        .done(function (response) {
            if (response && response.success) {
                const $container = button.closest('.tpa-dashboard-addon-l');
                if (response.data && response.data.activated === true) {
                    button.remove();
                    $container.find('.tpa-install-message').remove();
                    $container.append('<span class="installed">Activated</span>');
                } else {
                    // Not activated yet (e.g. Loco Translate missing)
                    let message = tpaDashboard.strings.installedSuccessfully;
                    if (response.data && response.data.message) {
                        message = String(response.data.message);
                    }
                    $container.find('.tpa-install-message').text(message);
                    button.text('Activate').prop('disabled', false);
                }
            } else {
                let errorMessage = 'Activation failed. Please try again.';
                if (response && response.data) {
                    if (typeof response.data === 'string') {
                        errorMessage = response.data;
                    } else if (response.data.message) {
                        errorMessage = String(response.data.message);
                    }
                }
                $wrapper.find('.tpa-install-message').text(errorMessage);
                button.text(originalText).prop('disabled', false);
            }

            $('.tpa-install-plugin').not(button).prop('disabled', false);
        })
        .fail(function () {
            const requestFailed = (typeof tpaDashboard !== 'undefined' && tpaDashboard.strings && tpaDashboard.strings.requestFailed)
                ? tpaDashboard.strings.requestFailed
                : 'Request failed. Please try again.';
            $wrapper.find('.tpa-install-message').text(requestFailed);
            button.text(originalText).prop('disabled', false);
            $('.tpa-install-plugin').not(button).prop('disabled', false);
        });
    });

/* =========================
     * Provider Toggle Switches
     * Save provider states to database
     * ========================= */
    var tpaPendingToggleRequests = 0;
    var tpaLatestSettingsTabVisible = null;

    function tpaMaybeReloadForSettingsTab() {
        if (tpaPendingToggleRequests > 0 || tpaLatestSettingsTabVisible === null) {
            return;
        }

        var settingsTabPresent = $('.nav-tab-wrapper a[data-tab="settings"]').length > 0;

        if (tpaLatestSettingsTabVisible !== settingsTabPresent) {
            window.location.reload();
        }
    }

    $(document).on('change', '.tpa-provider-toggle', function() {
        const $toggle = $(this);
        
        // Skip if toggle is disabled (Pro providers)
        if ($toggle.prop('disabled')) {
            return;
        }

        const savedStates = (typeof tpaDashboard !== 'undefined' && tpaDashboard.provider_states)
            ? tpaDashboard.provider_states
            : {};

        const yandexToggle = $('.tpa-provider-toggle[data-provider="yandex-translate"]');
        const chromeToggle = $('.tpa-provider-toggle[data-provider="chrome-built-in-ai"]');
        const edgeToggle = $('.tpa-provider-toggle[data-provider="edge-built-in-ai"]');

        const yandexEnabled = yandexToggle.length
            ? (yandexToggle.is(':checked') ? '1' : '0')
            : (savedStates.yandex_enabled || '1');
        const chromeEnabled = chromeToggle.length
            ? (chromeToggle.is(':checked') ? '1' : '0')
            : (savedStates.chrome_enabled || '1');
        const edgeEnabled = edgeToggle.length
            ? (edgeToggle.is(':checked') ? '1' : '0')
            : (savedStates.edge_enabled || '1');
        
        if (typeof tpaDashboard !== 'undefined' && tpaDashboard.ajax_url && tpaDashboard.nonce) {
            tpaPendingToggleRequests++;

            $.post(tpaDashboard.ajax_url, {
                action: 'tpa_save_provider_states',
                yandex_enabled: yandexEnabled,
                chrome_enabled: chromeEnabled,
                edge_enabled: edgeEnabled,
                _wpnonce: tpaDashboard.nonce
            }).done(function(response) {
                if (!response || !response.success) {
                    console.error('Failed to save provider states:', response);
                    return;
                }
                if (response.data && response.data.message) {
                    console.info(response.data.message, response.data.changed || {});
                }
                tpaLatestSettingsTabVisible = !!(response.data && response.data.settings_tab_visible);
            }).fail(function() {
                console.error('Failed to save provider states.');
            }).always(function() {
                tpaPendingToggleRequests--;
                tpaMaybeReloadForSettingsTab();
            });
        }
        
    });


});

