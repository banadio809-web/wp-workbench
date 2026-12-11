<?php


// Exit if accessed directly
if ( !defined('ABSPATH' ) )
    exit();

if( !class_exists('TRP_String_Translation_API_Term_Slug') ) {
    // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedClassFound -- TranslatePress API class.
    class TRP_String_Translation_API_Term_Slug {
        protected $type = 'term';
        protected $helper;
        protected $option_based_strings;
        protected $slug_query;
        protected $editor_actions;

        public function __construct( $settings ) {
            $this->helper               = new TRP_String_Translation_Helper();
            $this->option_based_strings = new TPA_SEO_Option_Based_Strings();
            $this->slug_query           = new TPA_SEO_Slug_Query();
            $this->editor_actions       = new TPA_SEO_Editor_Actions( $this->slug_query, $settings );
        }

        public function get_strings() {
            $this->helper->check_ajax( $this->type, 'get' );
            $trp                    = TRP_Translate_Press::get_trp_instance();
            $string_translation     = $trp->get_component( 'string_translation' );
            $config                 = $string_translation->get_configuration_options();
            $sanitized_args         = $this->helper->get_sanitized_query_args( $this->type );
            $dictionary_by_original = array();
            $found_items            = 0;
            $wp_query_args          = array( 'hide_empty' => false );


            // translation status filter
            if ( !empty( $sanitized_args['status'] ) ) {
                $wp_query_args['status'] = $sanitized_args['status'];
            }

            // order and orderby
            if ( !empty( $sanitized_args['orderby'] ) ) {
                if ( $sanitized_args['orderby'] === 'original' ) {
                    $wp_query_args['orderby'] = 'slug';
                }
                $wp_query_args['order'] = $sanitized_args['order'];
            }

            // search filter
            if ( !empty( $sanitized_args['s'] ) ) {
                $wp_query_args['search'] = $sanitized_args['s'];
            }

            if ( !empty( $sanitized_args['language'] ) ) {
                $wp_query_args['language'] = $sanitized_args['language'];
            }

            // taxonomy filter
            if ( empty( $sanitized_args['taxonomy'] ) ) {
                $wp_query_args['taxonomy'] = $this->option_based_strings->get_public_slugs( 'taxonomies', false, array(), false );
            } else {
                $wp_query_args['taxonomy'] = $sanitized_args['taxonomy'];
            }

            // pagination
            $wp_query_args['posts_per_page'] = $config['items_per_page'];
            $wp_query_args['offset'] = ( $sanitized_args['page'] - 1 ) * $config['items_per_page'];

            // query for needed strings
            $terms = $this->get_terms( $wp_query_args );

            $resulted_wp_query = $terms['query_results'];

            $found_items = $terms['total_terms'];

            if ( $resulted_wp_query && count( $resulted_wp_query ) > 0 ) {
                $wp_term_names = [];

                foreach ( $resulted_wp_query as $term ) {
                    $wp_term_names[] = $term->slug;
                }

                $translated_terms = $this->slug_query->get_translated_slugs_from_original( $wp_term_names );

                // construct dictionary by original
                $translationsArrays = new TPA_SEO_String_Translation_Array( $wp_term_names, $translated_terms, $this->type );
                $translationsArrays = $translationsArrays->get_formatted_translations_array();

                foreach ( $resulted_wp_query as $term ) {
                    $found_in_translation = false;
                    // it's possible that draft posts don't have slug yet so check if post_name is empty
                    if ( !empty( $term->slug ) ) {
                        $dictionary_original = $term->slug;
                        if ( empty( $term->taxonomy ) ) {
                            $dictionary_original .= esc_html__('(inactive)', 'automatic-translate-addon-for-translatepress' );
                        }

                        $dictionary = [
                            'original'          => $dictionary_original,
                            'type'              => $this->type,
                            'taxonomy'          => $term->taxonomy,
                            'translationsArray' => $translationsArrays[ strtolower( urlencode( $term->slug ) ) ]
                        ];

                        if ( isset( $wp_query_args['search'] ) ) {
                            // Use helper method to parse search input for exact match detection
                            $search_data = $this->helper->parse_search_input( $wp_query_args['search'] );
                            $is_exact_match = $search_data['is_exact_match'];
                            $search_term = $search_data['search_term'];
                            $term_slug_key = strtolower( urlencode( $term->slug ) );

                            if ( $is_exact_match ) {
                                foreach ( $translationsArrays[ $term_slug_key ] as $translationArray ) {
                                    if ( urldecode( $translationArray['translated'] ) === $search_term ) {
                                        $dictionary['foundInTranslation'] = true;
                                    }
                                }
                            } else {
                                foreach ( $translationsArrays[ $term_slug_key ] as $translationArray ) {
                                    if ( strpos( $translationArray['translated'], $search_term ) !== false ) {
                                        $dictionary['foundInTranslation'] = true;
                                    }
                                }
                            }
                        }

                        $dictionary_by_original[] = $dictionary;
                    }
                }
            }

            echo trp_safe_json_encode( array( //phpcs:ignore
                                              'dictionary' => $dictionary_by_original,
                                              'totalItems' => $found_items
            ) );
            wp_die();
        }

        /**
         * Save translations of term slugs
         *
         * Hooked to wp_ajax_trp_save_translations_term
         */
        public function save_strings() {
            $this->helper->check_ajax( $this->type, 'save' );
            $update_slugs = [];
            // phpcs:ignore WordPress.Security.NonceVerification.Missing, WordPress.Security.ValidatedSanitizedInput.InputNotValidated, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Nonce checked via $this->helper->check_ajax(), sanitized downstream.
            $slugs        = isset( $_POST['strings'] ) ? json_decode( wp_unslash( $_POST['strings'] ) ) : array();

            if ( !empty( $slugs ) ) {
                $update_slugs = $this->editor_actions->save_slugs( $slugs, $this->type );
            }

            echo trp_safe_json_encode( $update_slugs ); //phpcs:ignore
            wp_die();
        }

        /**
         * Retrieves taxonomy terms based on specified criteria, handling translation status and providing support for pagination.
         *
         * This function constructs a SQL query to fetch taxonomy terms from the WordPress database. It joins custom translation tables to allow
         * filtering by translation status. It supports various filters such as taxonomy types, search terms, translation status, and language.
         * It also provides pagination capabilities and ordering of the results.
         *
         * @param array $args Associative array of arguments to filter and retrieve terms. Supported keys are:
         *                    - 'taxonomy': (array|string) Taxonomies to include in the query.
         *                    - 'search': (string) Optional. Search term to match against term slugs.
         *                    - 'status': (array) Optional. Translation status to filter on, can include special flags to indicate not translated.
         *                    - 'language': (string) Optional. Language code to filter translations on, handled in the front-end.
         *                    - 'orderby': (string) Optional. Column to order by.
         *                    - 'order': (string) Optional. Order direction ('ASC' or 'DESC').
         *                    - 'posts_per_page': (int) Optional. Number of terms to limit the query to.
         *                    - 'offset': (int) Optional. Number of terms to skip for pagination.
         *
         * @return array Associative array containing:
         *               - 'query_results': Array of objects representing each term that matches the criteria.
         *               - 'total_terms': Integer representing the total number of terms that match the criteria before pagination.
         */
        private function get_terms( $args ) {
            global $wpdb;

            $slug_translation_table = $this->slug_query->get_translation_table_name();
            $slug_original_table    = $this->slug_query->get_original_table_name();

            $taxonomies = (array)$args['taxonomy'];

            $taxonomies_placeholders        = array_fill( 0, count( $taxonomies ), "%s" );
            $taxonomies_placeholders_string = implode( ',', $taxonomies_placeholders );

            $sql = "SELECT t.slug, tt.taxonomy FROM $wpdb->terms as t 
                        INNER JOIN $wpdb->term_taxonomy as tt ON t.term_id = tt.term_id 
                        LEFT JOIN $slug_original_table as so ON t.slug = so.original
                        LEFT JOIN $slug_translation_table as st ON st.original_id = so.id
                    WHERE t.slug NOT REGEXP '^[0-9]+(-[0-9]+)?$' AND tt.taxonomy IN ( $taxonomies_placeholders_string )";

            /* Using UNION to get orphan slugs that have no correspondence to the terms table
           null, null matches number of rows
           */
            $second_sql = " UNION SELECT so.original, null FROM $wpdb->terms as t 
                        RIGHT JOIN $slug_original_table as so ON t.slug = so.original
                        LEFT JOIN $slug_translation_table as st ON st.original_id = so.id
                    WHERE t.term_id IS NULL AND so.type = 'term'";

            $conditions = [];
            $second_conditions = [];
            $sql_params = $taxonomies;
            $second_sql_params = [];

            if ( ! empty( $args['search'] ) ) {
                // Use helper method to parse search input for exact match detection
                $search_data = $this->helper->parse_search_input( $args['search'] );
                $is_exact_match = $search_data['is_exact_match'];
                $search_term = $search_data['search_term'];

                if ( $is_exact_match ) {
                    // Use exact match
                    $search_value = urlencode( $search_term );
                    $conditions[] = "(t.slug = %s OR st.translated = %s)";
                    $second_conditions[] = "(so.original = %s OR st.translated = %s)";
                } else {
                    // Use LIKE with wildcards for partial match
                    $search_value = "%" . urlencode( $search_term ) . "%";
                    $conditions[] = "(t.slug LIKE %s OR st.translated LIKE %s)";
                    $second_conditions[] = "(so.original LIKE %s OR st.translated LIKE %s)";
                }

                $sql_params = array_merge( $sql_params, [$search_value, $search_value] );
                $second_sql_params = array_merge( $second_sql_params, [$search_value, $search_value] );
            }

            // Handle translation status
            if ( !empty( $args['status'] ) ) {
                $status          = (array)$args['status'];
                $filtered_status = array_filter( $status, function ( $value ) { return $value !== 0; } ); // Remove status 0

                if ( !empty( $args['language'] ) ) {
                    $has_language_arg = true;

                    // phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Dynamic SQL query for term slug translations.
                    $status_sub_query = $wpdb->prepare( "SELECT t.slug FROM $wpdb->terms as t
                                                                  INNER JOIN $wpdb->term_taxonomy as tt ON t.term_id = tt.term_id 
                                                                  LEFT JOIN $slug_original_table as so ON t.slug = so.original
                                                                  LEFT JOIN $slug_translation_table as st ON st.original_id = so.id
                                                               WHERE st.language = %s ", $args['language'] );
                }

                // Not translated only
                if ( $status === [ 0 ] ) {
                    /** When looking for non translated strings in a certain language, we search for status NULL or entries that are not found in the sub-query  */
                    $status_condition = isset( $has_language_arg ) ?
                        "(st.status IS NULL OR t.slug NOT IN ($status_sub_query))"
                        : "st.status IS NULL";

                    $conditions[] = $status_condition;
                } // Not translated and another status
                elseif ( in_array( 0, $status ) && count( $status ) > 1 ) {
                    $the_other_status = absint( $filtered_status[0] );

                    $status_condition = isset( $has_language_arg ) ?
                        $wpdb->prepare( "( ( st.status IS NULL OR t.slug NOT IN ($status_sub_query) ) OR ( st.status = %d AND st.language = %s ) )", $the_other_status, $args['language'] )
                        : $wpdb->prepare( "st.status IS NULL OR st.status = %d", $the_other_status );

                    $conditions[] = $status_condition;
                } // Automatically translated and manually translated
                else {
                    $status_placeholders = implode( ',', array_fill( 0, count( $status ), '%d' ) );

                    $conditions[] = isset( $has_language_arg ) ? "st.status IN ($status_placeholders) AND st.language = %s" : "st.status IN ($status_placeholders)";

                    $sql_params = array_merge( $sql_params, $status );

                    if ( isset( $has_language_arg ) ) $sql_params[] = $args['language'];
                }
            }

            if ( !empty( $conditions ) ) {
                $sql .= " AND " . implode( ' AND ', $conditions );
            }
            if ( !empty( $second_conditions ) ) {
                $second_sql .= " AND " . implode( ' AND ', $second_conditions );
            }

            /**
             * We use GROUP in order to eliminate slug duplicates.
             * Since slugs are replaced arbitrarily in the URL, regardless of the post, it doesn't matter which post ID is shown in the translation interface.
             */

            $sql .= " GROUP BY t.slug";

            $total_nr_terms = count( $wpdb->get_results( $wpdb->prepare( $sql, array_merge($sql_params, $second_sql_params ) ) ) ); // Get total nr of slugs before pagination

            // Append the ORDER BY clause
            if ( !empty( $args['orderby'] ) ) {
                $order_direction = strtoupper( $args['order'] );
                $sql             .= " ORDER BY t.{$args['orderby']} {$order_direction}";
            }

            $sql .= $second_sql;
            $sql_params = array_merge($sql_params, $second_sql_params );

            // Pagination
            if ( isset( $args['posts_per_page'] ) ) {
                $sql          .= " LIMIT %d";
                $sql_params[] = $args['posts_per_page'];

                if ( !empty( $args['offset'] ) ) {
                    $sql          .= " OFFSET %d";
                    $sql_params[] = $args['offset'];
                }
            }

            $prepared_query = $wpdb->prepare( $sql, $sql_params );

            $query_results = $wpdb->get_results( $prepared_query );
            // phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter

            foreach ( $query_results as $result ) {
                $result->slug = urldecode( $result->slug );
            }

            return [
                'query_results' => $query_results,
                'total_terms'   => $total_nr_terms
            ];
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