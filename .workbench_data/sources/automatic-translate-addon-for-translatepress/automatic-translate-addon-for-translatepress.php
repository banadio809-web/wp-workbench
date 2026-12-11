<?php

declare(strict_types=1);

/**
 * Plugin Name: AI Translation For TranslatePress
 * Description: Auto language translator add-on for TranslatePress to translate your website into any language using AI & Machine Translation tools—No API Key Needed!.
 * Author: Cool Plugins
 * Author URI: https://coolplugins.net/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=author_page&utm_content=plugins_list
 * Plugin URI:
 * Version: 2.1.1
 * License: GPL2
 * Text Domain:automatic-translate-addon-for-translatepress
 * Requires Plugins: translatepress-multilingual
 *
 *  @package TPA
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}
if ( defined( 'TPA_VERSION' ) ) {
	return;
}
define( 'TPA_VERSION', '2.1.1' );
define( 'TPA_FILE', __FILE__ );
define( 'TPA_PATH', plugin_dir_path( TPA_FILE ) );
define( 'TPA_URL', plugin_dir_url( TPA_FILE ) );
define('TPA_FEEDBACK_API',"https://feedback.coolplugins.net/");
if ( ! class_exists( 'TranslatePressAddon' ) ) {
	/**
	 * Main Class start here
	 */
	class TranslatePressAddon {

		/**
		 *  Construct the plugin object
		 */
		public function __construct() {

			register_activation_hook( __FILE__, array( $this, 'tpa_activate' ) );
            register_deactivation_hook( __FILE__, array( $this, 'tpa_deactivate' ) );
			add_filter( 'trp_string_groups', array( $this, 'tpa_string_groups' ) );
			add_action('admin_init', array($this, 'tpa_do_activation_redirect'));

			add_action( 'init', array( $this, 'tpa_load_plugin_text_domain' ) );
			add_action( 'plugins_loaded', array( $this, 'tpa_check_required_plugin' ) );
			if ( ! is_admin() ) {
				add_action( 'trp_translation_manager_footer', array( $this, 'tpa_register_assets' ) );
			}
			add_action( 'wp_ajax_tpa_get_strings', array( $this, 'tpa_getstrings' ) );
			add_action( 'wp_ajax_tpa_save_translations', array( $this, 'tpa_save_translations' ) );
			add_filter( 'plugin_action_links_' . plugin_basename( __FILE__ ), array( $this, 'tpa_settings_page_link' ) );
			add_filter('plugin_row_meta', array( $this,'tpa_add_docs_link_to_plugin_meta'), 10, 2);
			add_action('wp_ajax_tpa_update_translate_data', array($this, 'tpa_update_translate_data'));
			add_action( 'wp_ajax_tpa_install_plugin', array( $this, 'tpa_install_plugin' ) );
			add_action( 'wp_ajax_tpa_save_provider_states', array( $this, 'tpa_save_provider_states' ) );
			add_action( 'manage_posts_extra_tablenav', array( $this, 'tpa_render_bulk_translate_button' ), 20, 1 );
			// Register CPFM review ask, deactivation feedback and opt-in notice.
			add_action( 'init', array( $this, 'register_cpfm_notices' ), 999 );

			// Boot the CPFM usage cron (unconditional so wp-cron.php can run it).
			$this->init_cpfm_cron();

			// Load admin styles/scripts only on the login and admin screens.
			add_action( 'admin_enqueue_scripts', array( $this, 'tpa_enqueue_admin_assets' ) );

			add_action( 'admin_notices', array( $this, 'tpa_admin_notices' ), PHP_INT_MAX );

			// Add the action to hide unrelated notices
			// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- GET parameter used for read-only navigation, sanitized with sanitize_key()
			if(isset($_GET['page']) && sanitize_key($_GET['page']) === 'translatepress-tpap-dashboard'){
				add_action('admin_print_scripts', array($this, 'tpa_hide_unrelated_notices'));
			}

			if(!class_exists('Tpa_Dashboard')) {
				require_once TPA_PATH . 'admin/cpt_dashboard/cpt_dashboard.php';
				new Tpa_Dashboard();
			}

			// Initialize SEO module.
			$this->tpa_init_seo_module();
		}

		/**
		 * Bootstrap the SEO module.
		 *
		 * @return void
		 */
		private function tpa_init_seo_module() {
			if ( ! class_exists( 'TPA_SEO' ) ) {
				require_once TPA_PATH . 'includes/seo/class-tpa-seo.php';
			}
			TPA_SEO::instance();
		}




		/**
		 * Enqueue plugin admin assets only on login.
		 *
		 * @param string $hook_suffix Current admin page hook suffix.
		 * @return void
		 */
		public function tpa_enqueue_admin_assets( string $hook_suffix ): void {
			if ( ! is_user_logged_in() ) {
				return;
			}

			wp_enqueue_style( 'tpa_admin_styles', TPA_URL . 'assets/css/tpa-admin-style.css', null, TPA_VERSION, 'all' );
		}

		/**
		 * Create 'settings' link in plugins page.
		 *
		 * @param array $links use for pro plugin.
		 */
		public function tpa_settings_page_link( $links ) {
			$links[] = '<a style="font-weight:bold" target="_blank" href="' . esc_url( 'https://coolplugins.net/product/automatic-translate-addon-for-translatepress-pro/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=get_pro&utm_content=plugins_list#pricing' ) . '">Buy Pro</a>';
			return $links;
		}
		/**
		 * Redirect to the plugin settings page after activation.
		 */

		public function tpa_do_activation_redirect() {
			if (get_option('tpa_do_activation_redirect', false)) {
				update_option('tpa_do_activation_redirect', false);
				// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- GET parameter used for read-only activation redirect check, sanitized with sanitize_key()
				if (!isset($_GET['activate-multi']) || empty(sanitize_key($_GET['activate-multi']))) {
					wp_safe_redirect(admin_url('admin.php?page=translatepress-tpap-dashboard'));
					exit;
				}
			}

			if(!get_option('tpa-install-date')) {
				add_option('tpa-install-date', gmdate('Y-m-d h:i:s'));
			}

			if (!get_option('tpa_initial_save_version')) {
				add_option('tpa_initial_save_version', TPA_VERSION);
			}

			if(!get_option('tpa_provider_yandex_enabled')) {
				add_option('tpa_provider_yandex_enabled', '1');
			}
			
			if(!get_option('tpa_provider_chrome_enabled')) {
				add_option('tpa_provider_chrome_enabled', '1');
			}

			if(!get_option('tpa_provider_edge_enabled')) {
				add_option('tpa_provider_edge_enabled', '1');
			}
		}

        /**
         * Nonce action for plugin install/activate AJAX (slug + action specific).
         *
         * @param string $plugin_action install|activate
         * @param string $slug          Plugin slug.
         * @return string
         */
        private function tpa_plugin_ajax_nonce_action( $plugin_action, $slug ) {
            return 'tpa_' . $plugin_action . '_plugin_' . $slug;
        }

        public function tpa_install_plugin()
        {
            // Nonce action is per slug/action (tpa_{install|activate}_plugin_{slug}), so those fields must be
            // sanitized before check_ajax_referer(); no other $_POST data is used until after verification.
            // phpcs:ignore WordPress.Security.NonceVerification.Missing -- Presence check only; slug sanitized below before nonce.
            if (empty($_POST['slug'])) {
                wp_send_json_error([
                    'slug'         => '',
                    'errorCode'    => 'no_plugin_specified',
                    // phpcs:ignore WordPress.WP.I18n.TextDomainMismatch
                    'errorMessage' => __('No plugin specified.', 'automatic-translate-addon-for-translatepress'),
                ]);
            }

            // phpcs:ignore WordPress.Security.NonceVerification.Missing -- Used only to build nonce action; verified below.
            $slug = sanitize_key(wp_unslash($_POST['slug']));
            // phpcs:ignore WordPress.Security.NonceVerification.Missing -- Used only to build nonce action; verified below.
            $plugin_action = isset($_POST['plugin_action']) ? sanitize_key(wp_unslash($_POST['plugin_action'])) : 'install';
            if (! in_array($plugin_action, array('install', 'activate'), true)) {
                wp_send_json_error([
                    'errorMessage' => esc_html__('Invalid plugin action.', 'automatic-translate-addon-for-translatepress'),
                ]);
            }

            check_ajax_referer($this->tpa_plugin_ajax_nonce_action($plugin_action, $slug), '_wpnonce', true);
            if (! current_user_can('install_plugins')) {
                wp_send_json_error([
                    // phpcs:ignore WordPress.WP.I18n.TextDomainMismatch
                    'errorMessage' => __('Sorry, you are not allowed to install plugins on this site.', 'automatic-translate-addon-for-translatepress'),
                ]);
            }

            // Configuration for allowed plugins
            // 'files': array of main plugin files to check/activate (prioritized)
            // 'dependency': optional plugin that must be active
            // 'dependency_msg': error message if dependency is missing
            $plugins_config = [
                'automatic-translator-addon-for-loco-translate' => [
                    'files' => [
                        'loco-automatic-translate-addon-pro/loco-automatic-translate-addon-pro.php',
                        'automatic-translator-addon-for-loco-translate/automatic-translator-addon-for-loco-translate.php'
                    ],
                    'dependency'     => 'loco-translate/loco.php',
                    'dependency_msg' => 'Please activate Loco Translate plugin first.'
                ],
                'translate-words' => [
                    'files' => [
                        'translate-words/translate-wp-words.php'
                    ],
                    'dependency'     => null,
                    'dependency_msg' => ''
                ]
            ];

            if (!isset($plugins_config[$slug])) {
                wp_send_json_error([
                    'errorMessage' => esc_html__('Invalid plugin slug.', 'automatic-translate-addon-for-translatepress'),
                ]);
            }

            $config = $plugins_config[$slug];

            if (! current_user_can('activate_plugins')) {
                wp_send_json_error(['message' => 'Permission denied']);
            }

            // 1. Check if any version is already installed
            foreach ($config['files'] as $file) {
                if (file_exists(WP_PLUGIN_DIR . '/' . $file)) {
                    // Check dependency requirements before activation
                    if ($plugin_action === 'activate') {
                        if (!empty($config['dependency']) && !is_plugin_active($config['dependency'])) {
                            wp_send_json_error(['message' => $config['dependency_msg']]);
                        }
                    }

                    // Activate
                    $network_wide = is_multisite();
                    $result = activate_plugin($file, '', $network_wide, true);
                    if (is_wp_error($result)) {
                        wp_send_json_error(['message' => $result->get_error_message()]);
                    }
                    wp_send_json_success(['message' => 'Plugin activated successfully', 'activated' => true]);
                    return;
                }
            }

            // 2. Not installed, proceed to install from repository
            $this->install_plugin_from_repo($slug, $config);
        }

        /**
         * Helper to install plugin from WP Repository
         *
         * @param string $slug Plugin slug
         * @param array $config Plugin configuration
         */
        private function install_plugin_from_repo($slug, $config)
        {
            require_once ABSPATH . 'wp-admin/includes/class-wp-upgrader.php';
            require_once ABSPATH . 'wp-admin/includes/plugin-install.php';
            require_once ABSPATH . 'wp-admin/includes/plugin.php';

            $api = plugins_api('plugin_information', [
                'slug'   => $slug,
                'fields' => ['sections' => false],
            ]);

            if (is_wp_error($api)) {
                wp_send_json_error(['message' => $api->get_error_message()]);
            }

            $skin     = new WP_Ajax_Upgrader_Skin();
            $upgrader = new Plugin_Upgrader($skin);
            $result   = $upgrader->install($api->download_link);

            // Handle specific installation errors
            if (is_wp_error($result)) {
                wp_send_json_error(['message' => $result->get_error_message()]);
            } elseif (is_wp_error($skin->result)) {
                // Special handling for "Destination folder already exists"
                if ($skin->result->get_error_message() === 'Destination folder already exists.') {
                    $install_status = install_plugin_install_status($api);
                    if (current_user_can('activate_plugin', $install_status['file'])) {
                        // Check dependency
                        if (!empty($config['dependency']) && !is_plugin_active($config['dependency'])) {
                            wp_send_json_success(['message' => $config['dependency_msg'], 'activated' => false]);
                            return;
                        }

                        // phpcs:ignore WordPress.Security.NonceVerification.Missing -- Nonce already verified in tpa_install_plugin()
                        $pagenow = isset($_POST['pagenow']) ? sanitize_key(wp_unslash($_POST['pagenow'])) : '';
                        $network_wide = (is_multisite() && 'import' !== $pagenow);
                        $activation_result = activate_plugin($install_status['file'], '', $network_wide, true);

                        if (is_wp_error($activation_result)) {
                            wp_send_json_error(['message' => $activation_result->get_error_message()]);
                        } else {
                            wp_send_json_success(['activated' => true, 'message' => 'Plugin activated successfully']);
                        }
                    } else {
                        wp_send_json_error(['message' => $skin->result->get_error_message()]);
                    }
                } else {
                    wp_send_json_error(['message' => $skin->result->get_error_message()]);
                }
            } elseif ($skin->get_errors()->has_errors()) {
                wp_send_json_error(['message' => $skin->get_error_messages()]);
            } elseif (is_null($result)) {
                global $wp_filesystem;
                // phpcs:ignore WordPress.WP.I18n.TextDomainMismatch
                $error_msg = __('Unable to connect to the filesystem. Please confirm your credentials.', 'automatic-translate-addon-for-translatepress');
                if ($wp_filesystem instanceof WP_Filesystem_Base && is_wp_error($wp_filesystem->errors) && $wp_filesystem->errors->has_errors()) {
                    $error_msg = esc_html($wp_filesystem->errors->get_error_message());
                }
                wp_send_json_error(['message' => $error_msg]);
            }

            // Auto-activate after successful install
            $install_status = install_plugin_install_status($api);
            if (current_user_can('activate_plugin', $install_status['file'])) {
                // Dependency check before auto-activate
                if (!empty($config['dependency']) && !is_plugin_active($config['dependency'])) {
                    // Installed but can't activate due to dependency
                    wp_send_json_success(['message' => $config['dependency_msg'], 'activated' => false]);
                    return;
                }

                // phpcs:ignore WordPress.Security.NonceVerification.Missing -- Nonce already verified in tpa_install_plugin()
                $pagenow = isset($_POST['pagenow']) ? sanitize_key(wp_unslash($_POST['pagenow'])) : '';
                $network_wide = (is_multisite() && 'import' !== $pagenow);
                $activation_result = activate_plugin($install_status['file'], '', $network_wide, true);
                if (is_wp_error($activation_result)) {
                    wp_send_json_error(['message' => $activation_result->get_error_message()]);
                }
                wp_send_json_success(['message' => 'Plugin installed and activated successfully', 'activated' => true]);
            } else {
                wp_send_json_success(['message' => 'Plugin installed successfully', 'activated' => false]);
            }
        }

        /**
         * Save provider toggle states
         */
        public function tpa_save_provider_states() {
            // Verify nonce
            check_ajax_referer('tpa_provider_states_nonce', '_wpnonce', true);

            // Check user capabilities
            if (!current_user_can('manage_options')) {
                wp_send_json_error(['message' => esc_html__('You do not have permission to modify settings.', 'automatic-translate-addon-for-translatepress')]);
                wp_die();
            }

            // Get provider states from POST data
            $yandex_enabled = isset($_POST['yandex_enabled']) ? sanitize_text_field(wp_unslash($_POST['yandex_enabled'])) : '1';
            $chrome_enabled = isset($_POST['chrome_enabled']) ? sanitize_text_field(wp_unslash($_POST['chrome_enabled'])) : '1';
            $edge_enabled = isset($_POST['edge_enabled']) ? sanitize_text_field(wp_unslash($_POST['edge_enabled'])) : '1';

            // Save to database
            update_option('tpa_provider_yandex_enabled', $yandex_enabled === '1' ? '1' : '0');
            update_option('tpa_provider_chrome_enabled', $chrome_enabled === '1' ? '1' : '0');
            update_option('tpa_provider_edge_enabled', $edge_enabled === '1' ? '1' : '0');

            if ( ! function_exists( 'tpa_settings_tab_is_visible' ) ) {
                require_once TPA_PATH . 'includes/helpers.php';
            }

            wp_send_json_success(
                array(
                    'message'              => esc_html__( 'Provider settings saved successfully.', 'automatic-translate-addon-for-translatepress' ),
                    'settings_tab_visible' => tpa_settings_tab_is_visible(),
                )
            );
        }

		public function tpa_add_docs_link_to_plugin_meta($links, $file) {
			if (plugin_basename(__FILE__) === $file) {
				$docs_link = '<a href="https://docs.coolplugins.net/plugin/ai-translation-for-translatepress/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=docs&utm_content=plugins_list" target="_blank">Docs</a>';
				$multilingual_link = '<a target="_blank" href="' . esc_url( admin_url( 'plugin-install.php?s=Linguator+AI+Auto+Translate+Create+Multilingual+Sites&tab=search&type=term' ) ) . '">Create Multilingual Site</a>';
				$links[] = $docs_link;
				$links[] = $multilingual_link;
			}
			return $links;
		}

		/**
		 * Register CPFM review ask, deactivation feedback and usage-data opt-in notice.
		 *
		 * @since 2.1.1
		 * @return void
		 */
		public function register_cpfm_notices() {
			if ( ! is_admin() || ! class_exists( 'TRP_Translate_Press' ) ) {
				return;
			}

			static $registered = false;
			if ( $registered ) {
				return;
			}
			$registered = true;

			$loader = TPA_PATH . 'admin/cpfm-feedback/class-cpfm-loader.php';
			if ( ! file_exists( $loader ) ) {
				return;
			}

			require_once $loader;
			if ( class_exists( 'CPFM_Loader' ) ) {
				CPFM_Loader::load();
			}

			$name = 'AI Translation For TranslatePress';
			$page = 'translatepress-tpap-dashboard';

			// The Pro addon owns the review ask and deactivation feedback while it is active.
			$pro_active = defined( 'TPAP_VERSION' );

			// Same conditions as the legacy review notice.
			if ( class_exists( 'CPFM_Review' ) && ! $pro_active && $this->tpa_review_is_eligible() ) {
				CPFM_Review::cpfm_register(
					array(
						'id'          => 'tpa',
						'plugin_file' => TPA_FILE,
						'plugin_name' => $name,
						'review_url'  => 'https://wordpress.org/support/plugin/automatic-translate-addon-for-translatepress/reviews/#new-post',
						'capability'  => 'activate_plugins',
						'quiet_days'  => 0,
						'own_screens' => array( 'settings_page_' . $page ),
						// Eligibility (50K translated characters) is checked before registering.
						'trigger'     => array(
							'type'  => 'install_age',
							'hours' => 0,
						),
						'notice'      => array(
							'enabled'        => true,
							'template'       => 'two_step',
							'screens'        => array( 'plugins' ),
							'inline_screens' => array(),
							'defer_screens'  => array(),
						),
						'row'         => array( 'enabled' => true ),
						'legacy'      => array(
							'done_options'  => array(
								'tpa-ratingDiv'               => array( 'yes', 'done', 'dismissed' ),
								'cpt_review_notice_dismissed' => array( 'in_key' => 'tpa' ),
							),
							'install_dates' => array( 'tpa-install-date', 'tpa-installDate' ),
						),
						'i18n'        => array(
							'like_question' => sprintf(
								/* translators: %s: plugin name. */
								__( 'Do you like the %s plugin?', 'automatic-translate-addon-for-translatepress' ),
								$name
							),
							'yes_button'    => __( 'Yes, I like it', 'automatic-translate-addon-for-translatepress' ),
							'dismiss_link'  => __( 'Not good, dismiss', 'automatic-translate-addon-for-translatepress' ),
							'later_link'    => __( 'Ask me later', 'automatic-translate-addon-for-translatepress' ),
							'thanks_line'   => __( 'That is great to hear! A quick review on WordPress.org would really help us.', 'automatic-translate-addon-for-translatepress' ),
							'submit_button' => __( 'Submit review', 'automatic-translate-addon-for-translatepress' ),
							'no_link'       => __( 'I do not like it, dismiss', 'automatic-translate-addon-for-translatepress' ),
							'row_question'  => __( 'Do you like this plugin?', 'automatic-translate-addon-for-translatepress' ),
							'inline_title'  => sprintf(
								/* translators: %s: plugin name. */
								__( 'Enjoying %s?', 'automatic-translate-addon-for-translatepress' ),
								$name
							),
							'inline_text'   => __( 'A short review helps other site owners find it.', 'automatic-translate-addon-for-translatepress' ),
							'close_label'   => __( 'Close', 'automatic-translate-addon-for-translatepress' ),
						),
					)
				);
			}

			if ( class_exists( 'CPFM_Deactivation_Feedback' ) && ! $pro_active ) {
				CPFM_Deactivation_Feedback::cpfm_register(
					array(
						'id'                     => 'tpa',
						'slug'                   => 'automatic-translate-addon-for-translatepress',
						'plugin_name'            => $name,
						'version'                => TPA_VERSION,
						'api'                    => TPA_FEEDBACK_API,
						// Keep the legacy key + install-date option so site_id stays stable on the feedback server.
						'site_key'               => '17',
						'install_date_option'    => 'tpa-install-date',
						'initial_version_option' => 'tpa_initial_save_version',
						'reasons'                => array(
							'not_working'  => array(
								'title'       => __( "The plugin isn't working", 'automatic-translate-addon-for-translatepress' ),
								'placeholder' => __( 'Which problem did you run into? We read every reply.', 'automatic-translate-addon-for-translatepress' ),
							),
							'not_expected' => array(
								'title'       => __( "It didn't do what I expected", 'automatic-translate-addon-for-translatepress' ),
								'placeholder' => __( 'What were you hoping it would do?', 'automatic-translate-addon-for-translatepress' ),
							),
							'found_better' => array(
								'title'       => __( 'I found a better plugin', 'automatic-translate-addon-for-translatepress' ),
								'placeholder' => __( 'Mind sharing which one?', 'automatic-translate-addon-for-translatepress' ),
							),
							'temporary'    => array(
								'title'       => __( "It's a temporary deactivation", 'automatic-translate-addon-for-translatepress' ),
								'placeholder' => '',
							),
							'other'        => array(
								'title'       => __( 'Another reason', 'automatic-translate-addon-for-translatepress' ),
								'placeholder' => __( 'Please tell us more', 'automatic-translate-addon-for-translatepress' ),
							),
						),
						'i18n'                   => array(
							'title'        => __( 'Before you go…', 'automatic-translate-addon-for-translatepress' ),
							/* translators: %s: plugin name (bold). */
							'intro'        => __( 'What made you deactivate %s? Your answer helps us fix it.', 'automatic-translate-addon-for-translatepress' ),
							'submit'       => __( 'Submit & Deactivate', 'automatic-translate-addon-for-translatepress' ),
							'skip'         => __( 'Skip & Deactivate', 'automatic-translate-addon-for-translatepress' ),
							'deactivating' => __( 'Deactivating…', 'automatic-translate-addon-for-translatepress' ),
							'pick_reason'  => __( 'Please choose a reason.', 'automatic-translate-addon-for-translatepress' ),
							'close_label'  => __( 'Close', 'automatic-translate-addon-for-translatepress' ),
							/* translators: %s: company name. */
							'byline'       => __( 'A plugin by %s', 'automatic-translate-addon-for-translatepress' ),
							'consent'      => __( 'Submitting shares your reason plus your site URL, admin email and basic environment details (PHP, WordPress, active plugins). Skip & Deactivate sends nothing.', 'automatic-translate-addon-for-translatepress' ),
						),
					)
				);
			}

			// Register the "Help Improve Plugins" opt-in popup.
			if ( class_exists( 'CPFM_Feedback_Notice' ) ) {
				CPFM_Feedback_Notice::cpfm_register_notice(
					'cool_translations',
					array(
						'title'          => __( 'Translation Plugins by Cool Plugins', 'automatic-translate-addon-for-translatepress' ),
						'message'        => __( 'Help us make this plugin more compatible with your site by sharing non-sensitive site data.', 'automatic-translate-addon-for-translatepress' ),
						'plugin_name'    => 'tpa',
						'pages'          => array( $page ),
						'always_show_on' => array( $page ),
						'i18n'           => array(
							'panel_title' => __( 'Help Improve Plugins', 'automatic-translate-addon-for-translatepress' ),
							'yes_label'   => __( "Yes, it's OK", 'automatic-translate-addon-for-translatepress' ),
							'no_label'    => __( 'No, Thanks', 'automatic-translate-addon-for-translatepress' ),
							'more_info'   => __( 'More info', 'automatic-translate-addon-for-translatepress' ),
						),
					)
				);

				add_action( 'cpfm_after_opt_in_tpa', array( $this, 'tpa_cpfm_after_opt_in' ), 10, 0 );
				add_action( 'cpfm_after_opt_out_tpa', array( $this, 'tpa_cpfm_after_opt_out' ), 10, 0 );
			}

			// Keep the review ask off the plugin's own dashboard.
			add_action( 'admin_notices', array( $this, 'tpa_cpfm_hide_review_on_dashboard' ), 0 );
		}

		/**
		 * Legacy review-notice conditions: not rated, not dismissed, 50K+ characters translated.
		 *
		 * @since 2.1.1
		 * @return bool
		 */
		private function tpa_review_is_eligible() {
			$already_rated = get_option( 'tpa-ratingDiv' );
			if ( false !== $already_rated && 'no' !== $already_rated && '' !== $already_rated ) {
				return false;
			}

			$dismissed = get_option( 'cpt_review_notice_dismissed', array() );
			if ( is_array( $dismissed ) && ! empty( $dismissed['tpa'] ) ) {
				return false;
			}

			if ( ! class_exists( 'Tpa_Dashboard' ) ) {
				return false;
			}

			$data  = Tpa_Dashboard::get_translation_data( 'tpa' );
			$chars = is_array( $data ) && isset( $data['total_character_count'] ) ? absint( $data['total_character_count'] ) : 0;

			return $chars >= 50000;
		}

		/**
		 * Schedule the usage cron once the user opts in.
		 *
		 * @since 2.1.1
		 * @return void
		 */
		public function tpa_cpfm_after_opt_in() {
			update_option( 'tpa_feedback_opt_in', 'yes' );
			if ( class_exists( 'CPFM_Usage_Cron' ) ) {
				CPFM_Usage_Cron::cpfm_schedule_event( 'tpa_extra_data_update' );
			}
		}

		/**
		 * Clear the usage cron once the user opts out.
		 *
		 * @since 2.1.1
		 * @return void
		 */
		public function tpa_cpfm_after_opt_out() {
			update_option( 'tpa_feedback_opt_in', 'no' );
			wp_clear_scheduled_hook( 'tpa_extra_data_update' );
		}

		/**
		 * Remove the CPFM review notice on the plugin's own dashboard screen.
		 *
		 * @since 2.1.1
		 * @return void
		 */
		public function tpa_cpfm_hide_review_on_dashboard() {
			$screen = function_exists( 'get_current_screen' ) ? get_current_screen() : null;
			if ( ! $screen || empty( $screen->id ) ) {
				return;
			}
			if ( false === strpos( (string) $screen->id, 'translatepress-tpap-dashboard' ) ) {
				return;
			}
			if ( class_exists( 'CPFM_Review_Notice' ) ) {
				remove_action( 'admin_notices', array( 'CPFM_Review_Notice', 'cpfm_maybe_render' ), 10 );
			}
		}

		/**
		 * Boot and register the CPFM usage cron.
		 *
		 * @since 2.1.1
		 * @return void
		 */
		public function init_cpfm_cron() {
			$cron_file = TPA_PATH . 'admin/cpfm-feedback/cron/class-cron.php';
			if ( file_exists( $cron_file ) ) {
				require_once $cron_file;
			}
			$env_file = TPA_PATH . 'admin/cpfm-feedback/class-cpfm-environment.php';
			if ( file_exists( $env_file ) ) {
				require_once $env_file;
			}

			if ( ! class_exists( 'CPFM_Usage_Cron' ) ) {
				return;
			}

			CPFM_Usage_Cron::cpfm_register(
				array(
					'id'                      => 'tpa',
					'plugin_name'             => 'AI Translation For TranslatePress',
					'version'                 => TPA_VERSION,
					'api'                     => TPA_FEEDBACK_API,
					'cron_hook'               => 'tpa_extra_data_update',
					'consent_override_option' => 'tpa_feedback_opt_in',
					'consent_master_option'   => 'cpfm_opt_in_choice_cool_translations',
					// Keep the legacy key + install-date option so site_id stays stable on the feedback server.
					'install_date_option'     => 'tpa-install-date',
					'initial_version_option'  => 'tpa_initial_save_version',
					'site_key'                => '17',
				)
			);
		}

		/**
		 * Set settings on plugin activation.
		 */
		public function tpa_activate() {
			$active_plugins = get_option('active_plugins', array());
            if (!in_array("automatic-translate-addon-pro-for-translatepress/automatic-translate-addon-for-translatepress-pro.php", $active_plugins) && in_array("translatepress-multilingual/index.php", $active_plugins)) {
                add_option('tpa_do_activation_redirect', true);
            }

			update_option( 'tpa-v', TPA_VERSION );
			update_option( 'tpa-type', 'FREE' );
			update_option( 'tpa-installDate', gmdate( 'Y-m-d h:i:s' ) );
			update_option( 'tpa-ratingDiv', 'no' );

			if(!get_option('tpa-install-date')) {
				add_option('tpa-install-date', gmdate('Y-m-d h:i:s'));
			}

			if (!get_option( 'tpa_initial_save_version' ) ) {
				add_option( 'tpa_initial_save_version', TPA_VERSION );
			}

			if(!get_option('tpa_provider_yandex_enabled')) {
				add_option('tpa_provider_yandex_enabled', '1');
			}
			if(!get_option('tpa_provider_chrome_enabled')) {
				add_option('tpa_provider_chrome_enabled', '1');
			}

			if(!get_option('tpa_provider_edge_enabled')) {
				add_option('tpa_provider_edge_enabled', '1');
			}




			if ( 'yes' === get_option( 'tpa_feedback_opt_in' ) && class_exists( 'CPFM_Usage_Cron' ) ) {
				CPFM_Usage_Cron::cpfm_schedule_event( 'tpa_extra_data_update' );
			}


		}

		/**
		 * Set settings on plugin deactivation.
		 */
		public function tpa_deactivate() {

			wp_clear_scheduled_hook('tpa_extra_data_update');
			
		}
	/**
	 * Change string groups
	 */
	public function tpa_string_groups() {
		$string_groups = array(
			'slugs'           => 'Slugs',
			'metainformation' => 'Meta Information',
			'stringlist'      => 'String List',
			'gettextstrings'  => 'Gettext Strings',
			'images'          => 'Images',
			'videos'          => 'Videos',
			'audios'          => 'Audios',
			'dynamicstrings'  => 'Dynamically Added Strings',
		);
		return $string_groups;
	}


		/**
		 * Update translation data
		 */
		public function tpa_update_translate_data() {
			// Verify nonce
			if ( ! check_ajax_referer( 'auto-translate-press-nonces', false ) ) {
				wp_send_json_error( esc_html__( 'Invalid security token sent.', 'automatic-translate-addon-for-translatepress' ) );
				wp_die( '0', 400 );
				exit();
			}

			// Check user capabilities
			if (!current_user_can('manage_options')) {
				wp_send_json_error(array('message' => esc_html__('You do not have permission to modify translation data.', 'automatic-translate-addon-for-translatepress')));
				wp_die();
			}
			
			// Validate and decode the JSON data
			// phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- JSON is decoded first; individual fields are sanitized below.
			$raw_data = isset($_POST['data']) ? wp_unslash($_POST['data']) : '';
			if (empty($raw_data)) {
				wp_send_json_error(esc_html__('No data provided.', 'automatic-translate-addon-for-translatepress'));
				wp_die();
			}
			
			// Validate JSON structure before processing
			$data = json_decode($raw_data, true);
			if (json_last_error() !== JSON_ERROR_NONE) {
				wp_send_json_error(esc_html__('Invalid JSON data provided.', 'automatic-translate-addon-for-translatepress'));
				wp_die();
			}
			
			// Additional validation for JSON structure
			if (!is_array($data)) {
				wp_send_json_error(esc_html__('JSON data must decode to an array.', 'automatic-translate-addon-for-translatepress'));
				wp_die();
			}
			$provider = isset($data['provider']) ? sanitize_text_field($data['provider']) : '';
			$total_word_count = isset($data['totalWordCount']) ? absint($data['totalWordCount']) : 0;
			$total_char_count = isset($data['totalCharacterCount']) ? absint($data['totalCharacterCount']) : 0;
			$timestamp = isset( $data['date'] ) ? strtotime( sanitize_text_field( $data['date'] ) ) : false;
			$date = $timestamp ? gmdate( 'Y-m-d H:i:s', $timestamp ) : '';
			$source_lang = isset($data['default_lang']) ? sanitize_text_field($data['default_lang']) : '';
			$target_lang = isset($data['language_code']) ? sanitize_text_field($data['language_code']) : '';
			$time_taken = isset($data['timeTaken']) ? absint($data['timeTaken']) : 0;
			$post_id = isset($data['post_id']) ? absint($data['post_id']) : 0;
			if (class_exists('Tpa_Dashboard')) {
				$translation_data = array(
					'post_id' => $post_id,
					'service_provider' => $provider,
					'source_language' => $source_lang,
					'target_language' => $target_lang,
					'time_taken' => $time_taken,
					'string_count' => $total_word_count,
					'character_count' => $total_char_count,
					'date_time' => $date,
					'version_type' => 'free'
				);

				Tpa_Dashboard::store_options(
					'tpa',
					'post_id', 
					'update',
					$translation_data
				);

				wp_send_json_success( array( 'message' => esc_html__( 'Translation data updated successfully', 'automatic-translate-addon-for-translatepress' ) ) );
			} else {
				wp_send_json_error(array(
					'message' => esc_html__('Tpa_Dashboard class not found', 'automatic-translate-addon-for-translatepress') 
				));
			}
			exit;
		}

		/*
		|------------------------------------------------------------------------
		|  Hide unrelated notices
		|------------------------------------------------------------------------
		*/

		public function tpa_hide_unrelated_notices()
			{ // phpcs:ignore Generic.Metrics.CyclomaticComplexity.MaxExceeded, Generic.Metrics.NestingLevel.MaxExceeded
				$cfkef_pages = false;
				// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- GET parameter used for read-only navigation, sanitized with sanitize_key()
				if(isset($_GET['page']) && sanitize_key($_GET['page']) === 'translatepress-tpap-dashboard'){
					$cfkef_pages = true;
				}

				if ($cfkef_pages) {
					global $wp_filter;
					// Define rules to remove callbacks.
					$rules = [
						'user_admin_notices' => [], // remove all callbacks.
						'admin_notices'      => [],
						'all_admin_notices'  => [],
						'admin_footer'       => [
							'render_delayed_admin_notices', // remove this particular callback.
						],
					];
					$notice_types = array_keys($rules);
					foreach ($notice_types as $notice_type) {
						if (empty($wp_filter[$notice_type]->callbacks) || ! is_array($wp_filter[$notice_type]->callbacks)) {
							continue;
						}
						$remove_all_filters = empty($rules[$notice_type]);
						foreach ($wp_filter[$notice_type]->callbacks as $priority => $hooks) {
							foreach ($hooks as $name => $arr) {
								if (is_object($arr['function']) && is_callable($arr['function'])) {
									if ($remove_all_filters) {
										unset($wp_filter[$notice_type]->callbacks[$priority][$name]);
									}
									continue;
								}
								$class = ! empty($arr['function'][0]) && is_object($arr['function'][0]) ? strtolower(get_class($arr['function'][0])) : '';
								// Remove all callbacks except WPForms notices.
								if ($remove_all_filters && strpos($class, 'wpforms') === false) {
									unset($wp_filter[$notice_type]->callbacks[$priority][$name]);
									continue;
								}
								$cb = is_array($arr['function']) ? $arr['function'][1] : $arr['function'];
								// Remove a specific callback.
								if (! $remove_all_filters) {
									if (in_array($cb, $rules[$notice_type], true)) {
										unset($wp_filter[$notice_type]->callbacks[$priority][$name]);
									}
									continue;
								}
							}
						}
					}
				}

				add_action( 'admin_notices', array( $this, 'tpa_admin_notices' ), PHP_INT_MAX );
			}

		/**
		 * Relay plugin admin notices (survives admin_notices stripping on the dashboard page).
		 *
		 * @return void
		 */
		public function tpa_admin_notices() {
			do_action( 'tpa_display_admin_notices' );
		}

		/**
		 * Check if required "TranslatePress - Multilingual" plugin is activeF
		 * also register the plugin text domain
		 */

		public function tpa_load_plugin_text_domain(){
			// phpcs:ignore PluginCheck.CodeAnalysis.DiscouragedFunctions.load_plugin_textdomainFound -- Required for custom text domain loading
			load_plugin_textdomain( 'automatic-translate-addon-for-translatepress', false, basename( dirname( TPA_FILE ) ) . '/languages/' );
			if(!get_option('tpa-install-date')) {
				add_option('tpa-install-date', gmdate('Y-m-d h:i:s'));
			}

			if (!get_option( 'tpa_initial_save_version' ) ) {
                add_option( 'tpa_initial_save_version', TPA_VERSION );
            }
		}

		public function tpa_check_required_plugin() {

			if ( is_admin() && !defined( 'TPAP_VERSION' ) ) {
				require_once TPA_PATH . 'includes/helpers.php';
				include_once TPA_PATH . 'admin/tpap-register/tpap-admin-menu.php';
			}
		}

		
		/**
		 *  Register Assets
		 * Hooked to trp_translation_manager_footer.
		 */
		public function tpa_register_assets() {
			wp_register_script( 'tpa-yandex-widget', TPA_URL . 'assets/js/widget.js?widgetId=ytWidget&pageLang=en&widgetTheme=light&autoMode=false', array(), TPA_VERSION, true );
			wp_register_script( 'tpa-chrome-ai-translation', TPA_URL . 'assets/js/chrome-ai-translation.js', array(), TPA_VERSION, true );
			wp_register_script( 'tpscript', TPA_URL . 'assets/js/tpa-custom-script.min.js', array( 'jquery', 'jquery-ui-dialog', 'tpa-chrome-ai-translation' ), TPA_VERSION, true );
			wp_register_style( 'tpa-editor-styles', TPA_URL . 'assets/css/tpa-custom.min.css', null, TPA_VERSION, 'all' );
			$extra_data['preloader_path'] = TPA_URL . '/assets/images/preloader.gif';
			$extra_data['gt_preview']     = TPA_URL . '/assets/images/google.png';
			$extra_data['yt_preview']     = TPA_URL . '/assets/images/yandex.png';
			$extra_data['chrome_preview']     = TPA_URL . '/assets/images/chrome.png';
			$extra_data['edge_preview']       = TPA_URL . '/assets/images/edge.png';
			$extra_data['openai_preview']  = TPA_URL . '/assets/images/openAI.png';
			$extra_data['gemini_preview']  = TPA_URL . '/assets/images/google-gemini.png';
			$extra_data['anthropic_preview']  = TPA_URL . '/assets/images/anthropic.png';
			$extra_data['document_preview']  = TPA_URL . '/assets/images/document.svg';
        	$extra_data['error_preview'] = TPA_URL . '/assets/images/error-icon.svg';
			$extra_data['dashboard_url'] = admin_url('admin.php?page=');
			$extra_data['extra_class']= is_rtl() ? 'tpa-rtl' : '';
			$extra_data['ajax_url']       = admin_url( 'admin-ajax.php' );
			$extra_data['nonce']          = wp_create_nonce( 'auto-translate-press-nonces' );
			$extra_data['plugin_url']     = plugins_url();
			$extra_data['post_id']        = get_the_ID();
			$extra_data['provider_yandex_enabled'] = get_option('tpa_provider_yandex_enabled', '1');
			$extra_data['provider_chrome_enabled'] = get_option('tpa_provider_chrome_enabled', '1');
			$extra_data['provider_edge_enabled'] = get_option('tpa_provider_edge_enabled', '1');
			$extra_data['chrome_ai_bypass_browser_check'] = get_option('tpa_chrome_ai_bypass_browser_check', '0');
			$extra_data['chrome_ai_bypass_security_check'] = get_option('tpa_chrome_ai_bypass_security_check', '0');
			$extra_data['chrome_ai_bypass_api_check'] = get_option('tpa_chrome_ai_bypass_api_check', '0');
			$extra_data = apply_filters( 'tpa_editor_extra_data', $extra_data );
			wp_enqueue_script( 'tpa-chrome-ai-translation' );
			wp_enqueue_script( 'tpscript' );
			wp_localize_script( 'tpscript', 'extradata', $extra_data );
			wp_enqueue_script( 'tpa-yandex-widget' );
			wp_print_styles( 'tpa-editor-styles' );
		}
		/**
		 * Get Data From Database
		 * Hooked to wp_ajax_get_strings.
		 */
		public function tpa_getstrings() {
			// Verify nonce
			if (!check_ajax_referer('auto-translate-press-nonces', false)) {
				wp_send_json_error(array('message' => esc_html__('Security check failed.', 'automatic-translate-addon-for-translatepress')));
				wp_die();
			}

			// Check user capabilities
			if (!current_user_can('manage_options')) {
				wp_send_json_error(array('message' => esc_html__('You do not have permission to access translation strings.', 'automatic-translate-addon-for-translatepress')));
				wp_die();
			}

			$reg_exUrl = '/(http|https|ftp|ftps)\:\/\/[a-zA-Z0-9\-\.]+\.[a-zA-Z]{2,3}(\/\S*)?/';
			global $wpdb;
			$result           = array();
			$data             = array();
			$default_code     = isset($_POST['data']) ? sanitize_key(wp_unslash($_POST['data'])) : '';
			$default_language = isset( $_POST['default_lang'] ) ? sanitize_text_field( wp_unslash( $_POST['default_lang'] ) ) : '';
			$current_page_id  = isset( $_POST['dictionary_id'] ) ? sanitize_text_field( wp_unslash( $_POST['dictionary_id'] ) ) : '';
			$gettxt_id        = isset( $_POST['gettxt_id'] ) ? sanitize_text_field( wp_unslash( $_POST['gettxt_id'] ) ) : '';
			$strings_ID       = explode( ',', $current_page_id );
			$get_txt_ids      = explode( ',', $gettxt_id );
			$in_str_arrs      = array_fill( 0, count( $get_txt_ids ), '%d' );
			$in_strs          = join( ',', $in_str_arrs );
			$in_str_arr       = array_fill( 0, count( $strings_ID ), '%d' );
			$in_str           = join( ',', $in_str_arr );
			$def_lang         = strtolower( $default_language );
			$table2           = $wpdb->get_blog_prefix() . 'trp_gettext_' . strtolower( $default_code );
			$table1           = $wpdb->get_blog_prefix() . 'trp_dictionary_' . $def_lang . '_' . strtolower( $default_code );
			// Sanitize and validate IDs
			$sanitized_strings_ID = array_map('absint', $strings_ID);
			$sanitized_get_txt_ids = array_map('absint', $get_txt_ids);
			
			// Prevent empty IN() clauses
			if ( empty( $sanitized_strings_ID ) && empty( $sanitized_get_txt_ids ) ) {
				wp_send_json_error(
					array(
						'message' => esc_html__( 'No valid string IDs provided.', 'automatic-translate-addon-for-translatepress' ),
					)
				);
				wp_die();
			}

			// Build secure IN clauses
			$in_str_placeholders = implode(',', array_fill(0, count($sanitized_strings_ID), '%d'));
			$in_strs_placeholders = implode(',', array_fill(0, count($sanitized_get_txt_ids), '%d'));
			
			// Validate table names by ensuring they only contain allowed patterns
			$valid_table_pattern = '/^' . preg_quote($wpdb->get_blog_prefix(), '/') . '(trp_dictionary|trp_gettext)_[a-z0-9_]+$/';
			
			if (!preg_match($valid_table_pattern, $table1) || !preg_match($valid_table_pattern, $table2)) {
				wp_send_json_error(array('message' => 'Invalid table name'));
				return;
			}
			
			// Use esc_sql for table names
			$table1_name = esc_sql($table1);
			$table2_name = esc_sql($table2);
			$results_gettxt = array();
			$results        = array();
			if ( ! empty( $sanitized_strings_ID ) ) {
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Table names are validated and escaped with esc_sql(), placeholders are properly prepared
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Querying TranslatePress plugin tables (not WordPress core), caching not applicable for dynamic translation data
				$results_gettxt = $wpdb->get_results(
					$wpdb->prepare(
						// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Table names are validated and escaped with esc_sql(), placeholders are properly prepared
						"SELECT id, original_id, original FROM {$table1_name} WHERE id IN ($in_str_placeholders) AND status != %s",
						array_merge($sanitized_strings_ID, array('2'))
					)
				);
			}
			
			if ( ! empty( $sanitized_get_txt_ids ) ) {
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Querying TranslatePress plugin tables (not WordPress core), caching not applicable for dynamic translation data
				$results = $wpdb->get_results(
					$wpdb->prepare(
						// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Table names are validated and escaped with esc_sql(), placeholders are properly prepared
						"SELECT id, original FROM {$table2_name} WHERE id IN ($in_strs_placeholders) AND status != %s",
						array_merge($sanitized_get_txt_ids, array('2'))
					)
				);
			}
			$final_res        = array_merge( $results_gettxt, $results );
			if ( is_array( $final_res ) && count( $final_res ) > 0 ) {
				foreach ( $final_res as $row ) {
					$original_id = isset( $row->original_id ) ? absint( $row->original_id ) : '';
					$original    = isset( $row->original ) ? $row->original : '';
					$string      = htmlspecialchars_decode( $original );
					if ( $string != wp_strip_all_tags( $string ) ) {
						continue;
					} elseif ( preg_match( $reg_exUrl, $string ) ) {
						continue;
					}
					if ( $original_id == '' ) {
						$group = 'Gettext';
					} else {
						$group = 'String';
					}
					$data['strings']      = $string;
					$data['database_ids'] = isset( $row->id ) ? absint( $row->id ) : '';
					$data['data_group']   = $group;

					$result[] = $data;
				}
			}
			wp_send_json( $result );
		}
		/**
		 *  Save translation from ajax post
		 * Hooked to wp_ajax_save_translations.
		 */
		public function tpa_save_translations() {
			// Verify nonce
			if (!check_ajax_referer('auto-translate-press-nonces', false)) {
				wp_send_json_error(array('message' => esc_html__('Security check failed.', 'automatic-translate-addon-for-translatepress')));
				wp_die();
			}

			// Check user capabilities
			if (!current_user_can('manage_options')) {
				wp_send_json_error(array('message' => esc_html__('You do not have permission to modify translations.', 'automatic-translate-addon-for-translatepress')));
				wp_die();
			}

			// Validate POST data
			if (!isset($_POST['data']) || empty($_POST['data'])) {
				wp_send_json_error(array('message' => esc_html__('No translation data provided.', 'automatic-translate-addon-for-translatepress')));
				wp_die();
			}

			global $wpdb;
			
			// Sanitize and decode JSON data
			// phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- JSON is decoded first; individual fields are sanitized below.
			$raw_data = isset( $_POST['data'] ) ? wp_unslash($_POST['data']) : '';
			$decoded_data = json_decode( $raw_data, true );
			
			if (json_last_error() !== JSON_ERROR_NONE) {
				wp_send_json_error(array('message' => esc_html__('Invalid JSON data provided.', 'automatic-translate-addon-for-translatepress')));
				wp_die();
			}
			
			// Sanitize array values
			$strings = array();

			if ( is_array( $decoded_data ) ) {
				foreach ( $decoded_data as $key => $value ) {

					if ( ! is_array( $value ) ) {
						continue;
					}

					// Validate required keys
					$required_keys = array(
						'id',
						'translated',
						'status',
						'data_group',
						'language_code',
						'default_lang',
					);

					$missing_keys = array_diff( $required_keys, array_keys( $value ) );

					if ( ! empty( $missing_keys ) ) {
						continue;
					}

					// Validate scalar values
					foreach ( $required_keys as $required_key ) {
						if ( is_array( $value[ $required_key ] ) || is_object( $value[ $required_key ] ) ) {
							continue 2;
						}
					}
					$status = isset( $value['status'] ) ? absint( $value['status'] ) : 0;
					// Allow only known status values.
					$status = in_array( $status, array( 0, 1, 2 ), true ) ? $status : 0;

					// Normalize and sanitize
					$row = array(
						'id'            => absint( $value['id'] ),
						'translated'    => sanitize_textarea_field( $value['translated'] ),
						'status'        => $status,
						'data_group'    => sanitize_text_field( $value['data_group'] ),
						'language_code' => sanitize_key( $value['language_code'] ),
						'default_lang'  => sanitize_key( $value['default_lang'] ),
					);

					// Reject invalid IDs
					if ( empty( $row['id'] ) ) {
						continue;
					}

					// Restrict allowed groups
					if ( ! in_array( $row['data_group'], array( 'String', 'Gettext' ), true ) ) {
						continue;
					}

					$strings[ $key ] = $row;
				}
			}
			if ( empty( $strings ) ) {
				wp_send_json_error(
					array(
						'message' => esc_html__( 'No valid translation rows provided.', 'automatic-translate-addon-for-translatepress' ),
					)
				);
				wp_die();
			}
			if ( is_array( $strings ) && count( $strings ) > 0 ) {
				$table1_query = array();
				$table2_query = array();
				$table1       = null;
				$table2       = null;
				foreach ( $strings as $languages => $string ) {
					$types            = isset( $string['data_group'] ) ? sanitize_text_field( $string['data_group'] ) : '';
					$default_code     = isset( $string['language_code'] ) ? sanitize_text_field( $string['language_code'] ) : '';
					$default_language = isset( $string['default_lang'] ) ? sanitize_text_field( $string['default_lang'] ) : '';
					$def_lang         = strtolower( $default_language );
					$table2           = $wpdb->get_blog_prefix() . 'trp_gettext_' . strtolower( $default_code );
					$table1           = $wpdb->get_blog_prefix() . 'trp_dictionary_' . $def_lang . '_' . strtolower( $default_code );
					if ( $types === 'String' ) {
						$table_name     = sanitize_text_field( $table1 );
						$table1_query[] = $string;
					} else {
						$table_name     = sanitize_text_field( $table2 );
						$table2_query[] = $string;
					}
				}
				if ( null !== $table1 && null !== $table2 ) {
					$this->wp_insert_rows( $table1, true, 'id', $table1_query );
					$this->wp_insert_rows( $table2, true, 'id', $table2_query );
				}
				wp_die();
			}
		}
		/**
		 *  A method for inserting multiple rows into the specified table
		 *  Updated to include the ability to Update existing rows by primary key.
		 *
		 * @param string $wp_table_name use for pro plugin.
		 *
		 * @param bool   $update use for pro plugin.
		 *
		 * @param string $primary_key use for pro plugin.
		 *
		 * @param array  $row_arrays use for pro plugin.
		 */
		public function wp_insert_rows( $wp_table_name, $update = false, $primary_key = 'id', $row_arrays = array() ) {
			global $wpdb;
			
			// Validate inputs
			if (empty($wp_table_name) || empty($row_arrays) || !is_array($row_arrays)) {
				return false;
			}
			
			// Validate table name by ensuring it only contains allowed patterns
			$valid_table_pattern = '/^' . preg_quote($wpdb->prefix, '/') . '[a-zA-Z0-9_]+$/';
			if (!preg_match($valid_table_pattern, $wp_table_name)) {
				return false;
			}
			
			// Use esc_sql for table name
			$table_name = esc_sql($wp_table_name);
			
			// Validate primary key
			$primary_key = sanitize_key($primary_key);
			
			$success = true;
			
			// Process rows one by one using WordPress methods
			foreach ($row_arrays as $row_data) {
				// Filter out non-database fields
				$allowed = array( 'id', 'translated', 'status' ); 
				$data = array_intersect_key( $row_data, array_flip( $allowed ) );
				
				// Skip empty rows
				if (empty($data)) {
					continue;
				}
				
				// Use WordPress direct methods based on update parameter
				if ($update && isset($data[$primary_key])) {
					// Use update if primary key exists
					$where = array($primary_key => $data[$primary_key]);
					// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Using standard WordPress $wpdb->update() method for TranslatePress plugin tables
					$result = $wpdb->update($table_name, $data, $where);
				} else {
					// Use insert for new rows
					// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Using standard WordPress $wpdb->insert() method for TranslatePress plugin tables
					$result = $wpdb->insert($table_name, $data);
				}
				
				// Track if any operation fails
				if ($result === false) {
					$success = false;
				}
			}
			
			return $success;
		}

	/**
	 * Output the Bulk Translate button in the posts list table.
	 *
	 * Hooked into `manage_posts_extra_tablenav`.
	 *
	 * @param string $which 'top' or 'bottom' tablenav.
	 * @return void
	 */
	public function tpa_render_bulk_translate_button( $which ) {
		// Only show in the top toolbar.
		if ( 'top' !== $which ) {
			return;
		}

		// Don't show on Trash views.
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only: used only to decide button visibility, value sanitized.
		$current_status = isset( $_GET['post_status'] ) ? sanitize_key( wp_unslash( $_GET['post_status'] ) ) : '';
		if ( 'trash' === $current_status ) {
			return;
		}

		echo '<a type="button" class="button tpa-bulk-translate-btn" rel="noopener noreferrer" href="https://coolplugins.net/product/automatic-translate-addon-for-translatepress-pro/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=get_pro&utm_content=bulk_translate#pricing" target="_blank">' . esc_html__( 'AI Translate (Pro)', 'automatic-translate-addon-for-translatepress' ) . '</a>';
	}
		/**
		* TranslatePressAddon Class Close
		*/
	}
}
new TranslatePressAddon();
