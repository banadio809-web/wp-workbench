<?php


// Exit if accessed directly
if ( !defined('ABSPATH' ) )
    exit();

if( !class_exists('TRP_String_Translation_API_Other_Slug') ) {
    // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedClassFound -- TranslatePress API class.
    class TRP_String_Translation_API_Other_Slug
    {
        protected $type = 'other-slug';
        protected $helper;
        protected $slug_query;
        protected $editor_actions;

        public function __construct($settings)
        {
            $this->helper = new TRP_String_Translation_Helper();
            $this->slug_query = new TPA_SEO_Slug_Query();
            $this->editor_actions = new TPA_SEO_Editor_Actions( $this->slug_query, $settings );
        }

        public function get_strings()
        {
            $this->helper->check_ajax($this->type, 'get');
            $trp = TRP_Translate_Press::get_trp_instance();
            $string_translation = $trp->get_component('string_translation');
            $config = $string_translation->get_configuration_options();
            $sanitized_args = $this->helper->get_sanitized_query_args($this->type);
            $dictionary_by_original = [];

            $pagination_array = [
                'limit'     => $config['items_per_page'],
                'offset'    => ( $sanitized_args['page'] - 1 ) * $config['items_per_page'],
            ];

            $query_args = [
                'slug_type' => 'other'
            ];

            // translation status filter
            if ( !empty( $sanitized_args['status'] ) ) {
                $query_args['status'] = $sanitized_args['status'];
            }

            // order and orderby
            if ( !empty( $sanitized_args['orderby'] ) ) {
                if ( $sanitized_args['orderby'] === 'original' ) {
                    $query_args['order_by'] = 'original';
                }

                if ( $sanitized_args['orderby'] === 'id' ) {
                    $query_args['order_by'] = 'id';
                }

                $query_args['order'] = $sanitized_args['order'];
            }

            if ( !empty ( $sanitized_args['language'] ) ){
                $query_args['language'] = $sanitized_args['language'];
            }

            // search filter
            if ( !empty( $sanitized_args['s'] ) ) {
                $query_args['search'] = $sanitized_args['s'];
            }

            // get total items before pagination
            $found_items = $this->slug_query->get_original_slugs_count( $query_args );

            $query_args = array_merge( $query_args, $pagination_array );

            // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
            $query_args = apply_filters('trp_string_translation_query_args_' . $this->type, $query_args, $sanitized_args);

            // query for needed strings
            $resulted_wp_query = $this->slug_query->get_original_slugs( $query_args );
            $original_slugs    = [];

            foreach ( $resulted_wp_query as $translation ){
                if ( !preg_match('/^[0-9]+$/', $translation['original'] ) ) {
                    $original_slugs[] = $translation['original'];
                }
            }

            // Since we perform an inner join, one entry might appear multiple times - due to having translations for multiple languages
            $original_slugs = array_unique( $original_slugs );

            $translated_slugs = $this->slug_query->get_translated_slugs_from_original( $original_slugs );

            // construct dictionary by original
            $translationsArrays = new TPA_SEO_String_Translation_Array( $original_slugs, $translated_slugs, 'other' );
            $formatted_array = $translationsArrays->get_formatted_translations_array();
            $translationsArrays = $formatted_array;

            if ( $original_slugs  && count( $original_slugs ) > 0 ) {

                foreach ( $original_slugs as $slug ) {
                    $dictionary = [
                        'original' => $slug,
                        'type' => $this->type,
                        'translationsArray' => $translationsArrays[$slug]
                    ];

                    if ( isset( $query_args['search'] ) ) {
                        // Use helper method to parse search input for exact match detection
                        $search_data = $this->helper->parse_search_input( $query_args['search'] );
                        $is_exact_match = $search_data['is_exact_match'];
                        $search_term = $search_data['search_term'];

                        if ( $is_exact_match ) {
                            foreach ( $translationsArrays[ $slug ] as $translationArray ) {
                                if ( urldecode( $translationArray['translated'] ) === $search_term ) {
                                    $dictionary['foundInTranslation'] = true;
                                }
                            }
                        } else {
                            foreach ( $translationsArrays[ $slug ] as $translationArray ) {
                                if ( strpos( $translationArray['translated'], $search_term ) !== false ) {
                                    $dictionary['foundInTranslation'] = true;
                                }
                            }
                        }
                    }

                    $dictionary_by_original[] = $dictionary;
                }
            }

            echo trp_safe_json_encode(array( //phpcs:ignore
                                             'dictionary' => $dictionary_by_original,
                                             'totalItems' => $found_items
            ));
            wp_die();
        }



        public function save_strings()
        {
            $this->helper->check_ajax( $this->type, 'save' );
            $update_slugs = [];

            // phpcs:ignore WordPress.Security.NonceVerification.Missing -- Nonce verified above via $this->helper->check_ajax().
            if ( !empty( $_POST['strings'] ) ) {
                // phpcs:ignore WordPress.Security.NonceVerification.Missing, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Nonce verified above; sanitized downstream.
                $slugs = json_decode( wp_unslash( $_POST['strings'] ) );

                $update_slugs = $this->editor_actions->save_slugs( $slugs, $this->type );
            }

            echo trp_safe_json_encode( $update_slugs ); //phpcs:ignore
            wp_die();
        }

        public function delete_strings() {
            $this->helper->check_ajax( $this->type, 'delete' );
            $original_ids  = $this->helper->get_original_ids_from_post_request();
            $slug_query    = new TPA_SEO_Slug_Query();
            $items_deleted = $slug_query->delete_slugs_with_original_ids( $original_ids );

            echo trp_safe_json_encode( $items_deleted );//phpcs:ignore
            wp_die();

        }
    }
}