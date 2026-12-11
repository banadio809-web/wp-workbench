/* Manual string editor UI. Native TranslatePress handlers own editing and saving. */
(function() {
    "use strict";
    function getRouteKind() {
        var hash = (window.location.hash || "").toLowerCase();
        if (/^#\/slugs(\/|$)/.test(hash)) {
            return "slugs";
        }
        if (/^#\/(gettext|emails|regular)(\/|$)/.test(hash)) {
            return "strings";
        }
        return "";
    }
    function isSlugsRoute() {
        return getRouteKind() === "slugs";
    }
    function getStringTypeFromRoute() {
        var match = (window.location.hash || "").toLowerCase().match(/^#\/(gettext|emails|regular)/);
        return match ? match[1] : "gettext";
    }
    function getUi() {
        return window.tpaFreeSlugsUi || {};
    }
    function markSlugsScreen() {
        var container = document.querySelector(".trp-string-translation-inner-container");
        if (!container) {
            return null;
        }
        // Shared polish for Gettext / Emails / Regular / Slugs toolbars.
                container.classList.add("tpa-seo-st-ui");
        enhanceEditorLayout(container);
        // Never let Google Translate Widget rewrite the visible string table —
        // originals must stay in the source language for scrape/match/save.
                container.classList.add("notranslate");
        container.setAttribute("translate", "no");
        var tableRoot = document.getElementById("trp-string-tables-root");
        if (tableRoot) {
            tableRoot.classList.add("notranslate");
            tableRoot.setAttribute("translate", "no");
        }
        var onSlugs = isSlugsRoute();
        container.classList.toggle("tpa-seo-slugs-screen", onSlugs);
        if (!onSlugs) {
            container.classList.remove("tpa-seo-slugs-pending-language");
        }
        return container;
    }
    function updateEmptyPostIdColumns(container) {
        container.querySelectorAll("table.trp-strings-table").forEach(function(table) {
            var rows = table.querySelectorAll("tbody tr.trp-string-table-row");
            var cells = table.querySelectorAll("tbody tr.trp-string-table-row .trp-table-data-id");
            var hasId = Array.prototype.some.call(cells, function(cell) {
                return (cell.textContent || "").trim() !== "";
            });
            var loader = table.querySelector("#trp-table-loader");
            var loading = loader && loader.getClientRects().length > 0;
            var hide = !!table.querySelector("th#trp-column-id") && rows.length > 0 && !hasId && !loading;
            if (table.classList.contains("tpa-seo-empty-post-id") !== hide) {
                table.classList.toggle("tpa-seo-empty-post-id", hide);
            }
        });
    }
    function enhanceEditorLayout(container) {
        updateEmptyPostIdColumns(container);
        // TranslatePress compares status strings for its color classes, but saves
        // can return numeric statuses. Match localized labels after every Vue update.
                var statusFilters = window.trp_string_translation_data && window.trp_string_translation_data.translation_status_filters;
        var statusLabels = statusFilters && statusFilters.translation_status || {};
        var badgeStates = [ [ "human_reviewed", "Manually translated", "tpa-seo-manual-status" ], [ "machine_translated", "Automatically translated", "tpa-seo-automatic-status" ], [ "gettext_translated_in_language_file", "Gettext file translation", "tpa-seo-file-status" ], [ "not_translated", "Not translated", "tpa-seo-untranslated-status" ] ];
        container.querySelectorAll(".trp-language-translation-status-item > span").forEach(function(badge) {
            var label = (badge.textContent || "").trim();
            badgeStates.forEach(function(state) {
                var matches = label === (statusLabels[state[0]] || state[1]);
                if (badge.classList.contains(state[2]) !== matches) {
                    badge.classList.toggle(state[2], matches);
                }
            });
        });
        var i18n = getUi().i18n || {};
        // Both native buttons call Vue's filter(), which includes the search
        // text and all selected filters. Keep the search-row action as the one
        // visible submit button, without replacing its existing click handler.
                var applyButton = container.querySelector(".trp-search-box .trp-filter-button");
        var applyLabel = i18n.applyFilters || "Apply filters";
        if (applyButton && applyButton.value !== applyLabel) {
            applyButton.value = applyLabel;
        }
        var searchBox = container.querySelector(".trp-search-box");
        var originalClear = container.querySelector("#trp-clear-filter-button");
        if (searchBox && originalClear) {
            var clearButton = searchBox.querySelector(".tpa-seo-clear-filters-button");
            if (!clearButton) {
                clearButton = document.createElement("button");
                clearButton.type = "button";
                clearButton.className = "tpa-seo-clear-filters-button";
                clearButton.textContent = i18n.clearFilters || "Clear filters";
                clearButton.addEventListener("click", function() {
                    var nativeClear = container.querySelector("#trp-clear-filter-button");
                    if (nativeClear) {
                        nativeClear.click();
                    }
                });
                searchBox.appendChild(clearButton);
            }
            var clearDisabled = originalClear.classList.contains("trp-clear-filter-disabled");
            if (clearButton.disabled !== clearDisabled) {
                clearButton.disabled = clearDisabled;
            }
        }
        var editor = document.getElementById("trp-editor");
        if (editor && !editor.classList.contains("tpa-seo-editor-ui")) {
            editor.classList.add("tpa-seo-editor-ui");
        }
        if (editor && editor.classList.contains("tpa-seo-slug-editor") !== isSlugsRoute()) {
            editor.classList.toggle("tpa-seo-slug-editor", isSlugsRoute());
        }
        var labels = {
            "trp-filter-language": i18n.languageLabel,
            "trp-filter-domain": i18n.domainLabel,
            "trp-filter-type": i18n.typeLabel
        };
        container.querySelectorAll(".trp-filter-dropdowns select").forEach(function(select) {
            var wrapper = select.closest(".trp-filter");
            if (!wrapper || wrapper.querySelector(".tpa-seo-filter-label")) {
                return;
            }
            var label = document.createElement("label");
            label.className = "tpa-seo-filter-label";
            label.htmlFor = select.id;
            label.textContent = labels[select.id] || select.options[0] && select.options[0].textContent || "";
            wrapper.insertBefore(label, wrapper.firstChild);
        });
        var langSelect = container.querySelector("#trp-filter-language");
        if (langSelect) {
            var defaultOpt = langSelect.querySelector('option[value="trp_default"]');
            if (defaultOpt && defaultOpt.textContent.trim() === "Language") {
                defaultOpt.textContent = "All languages";
            }
        }
        var title = container.querySelector(".trp-title-rescan");
        var description = container.querySelector(".tpa-seo-editor-description");
        var type = isSlugsRoute() ? "slugs" : getStringTypeFromRoute();
        var text = i18n[type + "Description"];
        if (title && text) {
            if (!description) {
                description = document.createElement("p");
                description.className = "tpa-seo-editor-description";
                title.appendChild(description);
            }
            if (description.textContent !== text) {
                description.textContent = text;
            }
        }
        var sidebarHeader = document.getElementById("trp-controls-section-content-string-translation");
        if (sidebarHeader) {
            if (!sidebarHeader.querySelector(".tpa-seo-back-to-strings")) {
                var back = document.createElement("button");
                back.type = "button";
                back.className = "button tpa-seo-back-to-strings";
                back.textContent = i18n.backToStrings || "Back to strings";
                back.addEventListener("click", function() {
                    var preview = document.getElementById("trp-preview");
                    if (preview) {
                        preview.scrollIntoView({
                            block: "start"
                        });
                        var search = preview.querySelector("#trp-string-search-input");
                        if (search) {
                            search.focus({
                                preventScroll: true
                            });
                        }
                    }
                });
                sidebarHeader.appendChild(back);
            }
            var heading = sidebarHeader.querySelector(".tpa-seo-sidebar-heading");
            if (!heading) {
                heading = document.createElement("h2");
                heading.className = "tpa-seo-sidebar-heading";
                sidebarHeader.insertBefore(heading, sidebarHeader.firstChild);
            }
            var headingText = isSlugsRoute() ? i18n.slugEditorTitle : i18n.stringEditorTitle;
            if (headingText && heading.textContent !== headingText) {
                heading.textContent = headingText;
            }
        }
        document.querySelectorAll("#trp-translation-section .trp-language-container").forEach(function(box) {
            var readonly = box.querySelector(".trp-translation-input[readonly]");
            var caption = box.querySelector(".tpa-seo-language-caption");
            if (!caption) {
                caption = document.createElement("div");
                caption.className = "tpa-seo-language-caption";
                box.insertBefore(caption, box.firstChild);
            }
            var captionText = readonly ? i18n.sourceLabel : i18n.translationLabel;
            if (captionText && caption.textContent !== captionText) {
                caption.textContent = captionText;
            }
            var help = box.querySelector(".tpa-seo-slug-help");
            if (isSlugsRoute() && !readonly && i18n.slugHelp) {
                if (!help) {
                    help = document.createElement("p");
                    help.className = "tpa-seo-slug-help";
                    help.textContent = i18n.slugHelp;
                    var translations = box.querySelector(".trp-translations-for-language");
                    if (translations) {
                        translations.insertAdjacentElement("afterend", help);
                    }
                }
            } else if (help) {
                help.remove();
            }
        });
    }
    function isSidebarStringSelected() {
        var section = document.getElementById("trp-translation-section");
        if (!section) {
            return false;
        }
        var parent = section.closest(".trp-controls-section");
        if (parent && parent.style.display === "none") {
            return false;
        }
        if (section.offsetParent === null) {
            return false;
        }
        return true;
    }
    function updateSidebarEmptyState() {
        var container = document.getElementById("trp-controls-container-string-translation");
        if (!container) {
            return;
        }
        var firstSection = document.getElementById("trp-controls-section-first");
        if (!firstSection) {
            return;
        }
        var emptyState = document.getElementById("tpa-seo-sidebar-empty-state");
        if (!emptyState) {
            emptyState = document.createElement("div");
            emptyState.id = "tpa-seo-sidebar-empty-state";
            emptyState.className = "tpa-seo-sidebar-empty-state";
            emptyState.innerHTML = '<div class="tpa-seo-sidebar-empty-icon">' + '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' + '<path d="m5 8 6 6"/>' + '<path d="m4 14 6-6 2-3"/>' + '<path d="M2 5h12"/>' + '<path d="M7 2h1"/>' + '<path d="m22 22-5-10-5 10"/>' + '<path d="M14 18h6"/>' + "</svg>" + "</div>" + '<h3 class="tpa-seo-sidebar-empty-title">Select a slug to translate</h3>' + '<p class="tpa-seo-sidebar-empty-desc">Click a slug in the table to view or edit its translation.</p>';
            if (firstSection.nextSibling) {
                container.insertBefore(emptyState, firstSection.nextSibling);
            } else {
                container.appendChild(emptyState);
            }
        }
        var isSlugs = isSlugsRoute();
        var isStrings = getRouteKind() === "strings";
        if (!isSlugs && !isStrings) {
            emptyState.style.display = "none";
            return;
        }
        var ui = getUi();
        var i18n = ui.i18n || {};
        var titleEl = emptyState.querySelector(".tpa-seo-sidebar-empty-title");
        var descEl = emptyState.querySelector(".tpa-seo-sidebar-empty-desc");
        if (titleEl && descEl) {
            if (isSlugs) {
                titleEl.textContent = i18n.selectSlugTitle || "Select a slug to translate";
                descEl.textContent = i18n.selectSlugDesc || "Click a slug in the table to view or edit its translation.";
            } else {
                titleEl.textContent = i18n.selectStringTitle || "Select a string to translate";
                descEl.textContent = i18n.selectStringDesc || "Click a string in the table to view or edit its translation.";
            }
        }
        var isSelected = isSidebarStringSelected();
        var upsellSection = document.getElementById("trp-upsell-section-container");
        var upsellVisible = upsellSection && upsellSection.offsetParent !== null;
        if (!isSelected && !upsellVisible) {
            emptyState.style.display = "flex";
        } else {
            emptyState.style.display = "none";
        }
    }
    function placeUpgradeButton() {
        var config = window.tpaStringEditorUpgrade;
        if (!config || !config.url) {
            return;
        }
        var actions = document.querySelector(".trp-string-translation-inner-container .trp-bulk-actions");
        if (!actions || actions.querySelector(".tpa-string-editor-upgrade-button")) {
            return;
        }
        var link = document.createElement("a");
        link.className = "button tpa-string-editor-upgrade-button";
        link.textContent = config.label;
        link.href = config.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        actions.appendChild(link);
    }
    function enhanceInactiveSlugsCard() {
        var canvas = document.querySelector(".trp-string-translation-inner-container");
        var inactive = isSlugsRoute() && !getUi().isOfficialSeo && !getUi().isSlugsEnabled;
        if (canvas && canvas.classList.contains("tpa-seo-inactive-slugs-screen") !== inactive) {
            canvas.classList.toggle("tpa-seo-inactive-slugs-screen", inactive);
        }
        if (!isSlugsRoute()) {
            return;
        }
        var ui = getUi();
        if (ui.isOfficialSeo || ui.isSlugsEnabled) {
            return;
        }
        var upsaleEl = document.querySelector(".trp-text-and-image-upsale-slugs");
        if (upsaleEl) {
            if (!upsaleEl.querySelector(".tpa-seo-slugs-inactive-card")) {
                upsaleEl.innerHTML = ui.inactiveSlugsHtml;
            }
            return;
        }
        var oldText = document.querySelector(".trp-text-upsale-slugs");
        if (oldText && !oldText.querySelector(".tpa-seo-slugs-inactive-card")) {
            var parent = oldText.closest(".trp-text-and-image-upsale-slugs") || oldText.parentElement;
            if (parent) {
                parent.innerHTML = ui.inactiveSlugsHtml;
            }
        }
    }
    function refresh() {
        if (!getUi().isSlugsEnabled) {
            enhanceInactiveSlugsCard();
            return;
        }
        const container = markSlugsScreen();
        if (!container) return;
        placeUpgradeButton();
        updateSidebarEmptyState();
    }
    let queued = false;
    function schedule() {
        if (queued) return;
        queued = true;
        window.requestAnimationFrame(function() {
            queued = false;
            refresh();
        });
    }
    function init() {
        refresh();
        const root = document.getElementById("trp-editor");
        if (root) new MutationObserver(schedule).observe(root, {
            childList: true,
            subtree: true,
            characterData: true
        });
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
    window.addEventListener("hashchange", schedule);
    window.addEventListener("popstate", schedule);
    document.addEventListener("trp_trigger_perform_action_event", schedule);
    document.addEventListener("trp_trigger_hide_loading_table_event", schedule);
    document.addEventListener("click", function(event) {
        if (window.matchMedia("(max-width: 900px)").matches && event.target.closest(".trp-table-data-original .row-title, .trp-table-data-original .row-actions .edit a")) {
            window.setTimeout(function() {
                const controls = document.getElementById("trp-controls");
                if (controls && isSidebarStringSelected()) controls.scrollIntoView({
                    block: "start"
                });
            }, 200);
        }
    });
})();
