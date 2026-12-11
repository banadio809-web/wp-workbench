<?php


// Exit if accessed directly
if ( !defined('ABSPATH' ) )
    exit();

if( !class_exists('TRP_String_Translation_API_Post_Slug') ) {
    // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedClassFound -- TranslatePress API class.
    class TRP_String_Translation_API_Post_Slug
    {
        protected $type = 'postslug';
        protected $helper;
        protected $option_based_strings;
        protected $slug_query;

        public function __construct($settings)
        {
            $this->helper = new TRP_String_Translation_Helper();
            $this->option_based_strings = new TPA_SEO_Option_Based_Strings();
            $this->slug_query = new TPA_SEO_Slug_Query();
        }

        public function get_strings()
        {
            $this->helper->check_ajax($this->type, 'get');
            $trp = TRP_Translate_Press::get_trp_instance();
            $string_translation = $trp->get_component('string_translation');
            $config = $string_translation->get_configuration_options();
            $sanitized_args = $this->helper->get_sanitized_query_args($this->type);
            $dictionary_by_original = array();
            $found_items = 0;

            // pagination
            $wp_query_args = array(
                'posts_per_page' => $config['items_per_page'],
                'offset' => ($sanitized_args['page'] - 1) * $config['items_per_page']
            );

            // translation status filter
            if (!empty($sanitized_args['status'])) {
                $wp_query_args['status'] = $sanitized_args['status'];
            }

            // order and orderby
            if (!empty($sanitized_args['orderby'])) {
                if ($sanitized_args['orderby'] === 'original') {
                    $wp_query_args['orderby'] = 'post_name';
                }
                if ($sanitized_args['orderby'] === 'id') {
                    $wp_query_args['orderby'] = 'ID';
                }
                $wp_query_args['order'] = $sanitized_args['order'];
            }

            // search filter
            if (!empty($sanitized_args['s'])) {
                $wp_query_args['search'] = $sanitized_args['s'];
            }

            // post status filter
            if ($sanitized_args['post-status'] != 'trp_any') {
                $wp_query_args['post_status'] = (empty($sanitized_args['post-status'])) ? 'publish' : $sanitized_args['post-status'];
            }

            // post type filter
            if (empty($sanitized_args['post-type'])) {
                $wp_query_args['post_type'] = $this->option_based_strings->get_public_slugs('post_types', false, array(), false);
            } else {
                $wp_query_args['post_type'] = $sanitized_args['post-type'];
            }

            if ( !empty( $sanitized_args['language'] ) && !empty( $sanitized_args['status'] ) ){
                $wp_query_args['language'] = $sanitized_args['language'];
            }

            // query for needed strings
            $posts = $this->get_posts( $wp_query_args );

            $resulted_wp_query = $posts['query_results'];

            if ( $resulted_wp_query && count( $resulted_wp_query ) > 0 ) {

                $found_items = $posts['total_posts'];
                $post_slugs = array();

                foreach ( $resulted_wp_query as $post ) {
                    $post_slugs[] = $post->post_name;
                }

                $translated_posts = $this->slug_query->get_translated_slugs_from_original( $post_slugs );

                // construct dictionary by original
                $translationsArrays = new TPA_SEO_String_Translation_Array( $post_slugs, $translated_posts, 'post' );

                $translationsArrays = $translationsArrays->get_formatted_translations_array();

                foreach ($resulted_wp_query as $post) {
                    // it's possible that draft posts don't have slug yet so check if post_name is empty
                    if (!empty($post->post_name)) {
                        $curr_post_name = $post->post_name;
                        $dictionary_original = urldecode( $curr_post_name );
                        if ( empty( $post->ID ) ) {
                            $dictionary_original .= esc_html__('(inactive)', 'automatic-translate-addon-for-translatepress' );
                        }
                        $dictionary = [
                            'original' => $dictionary_original,
                            'post_type' => $post->post_type,
                            'type' => $this->type,
                            'post_id' => $post->ID,
                            'translationsArray' => $translationsArrays[$curr_post_name]
                        ];

                        if ( isset( $wp_query_args['search'] ) ) {
                            // Use helper method to parse search input for exact match detection
                            $search_data = $this->helper->parse_search_input( $wp_query_args['search'] );
                            $is_exact_match = $search_data['is_exact_match'];
                            $search_term = $search_data['search_term'];

                            if ( $is_exact_match ) {
                                foreach ( $translationsArrays[ $curr_post_name ] as $translationArray ) {
                                    if ( urldecode( $translationArray['translated'] ) === $search_term ) {
                                        $dictionary['foundInTranslation'] = true;
                                    }
                                }
                            } else {
                                foreach ( $translationsArrays[ $curr_post_name ] as $translationArray ) {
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

            echo trp_safe_json_encode(array( //phpcs:ignore
                'dictionary' => $dictionary_by_original,
                'totalItems' => $found_items
            ));
            wp_die();
        }

        /**
         * Retrieves posts based on various filtering criteria including post type, status, search terms, and translation status.
         *
         * Constructs an SQL query to fetch posts from the WordPress database while joining translation tables to
         * filter by translation status and language. It supports advanced filtering such as searching by post name,
         * filtering by translation status (translated, not translated), and pagination.
         *
         * @param array $args Associative array of arguments to filter and retrieve posts. Supported keys are:
         *                    - 'post_type': (array|string) Post types to include in the query.
         *                    - 'post_status': (string) Specific post status to filter on. If omitted, defaults to excluding 'auto-draft' and 'inherit'.
         *                    - 'search': (string) Optional. Search term to match against post names.
         *                    - 'status': (array) Optional. Translation status to filter on, can include special flags to indicate not translated.
         *                    - 'language': (string) Optional. Language code to filter translations on.
         *                    - 'orderby': (string) Optional. Column to order by.
         *                    - 'order': (string) Optional. Order direction ('ASC' or 'DESC').
         *                    - 'posts_per_page': (int) Optional. Number of posts to limit the query to.
         *                    - 'offset': (int) Optional. Number of posts to skip.
         *
         * @return array Associative array containing:
         *               - 'query_results': Array of objects representing each post that matches the criteria.
         *               - 'total_posts': Integer representing the total number of posts that match the criteria before pagination.
         */
        private function get_posts( $args ){
            global $wpdb;

            // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
            $excluded_post_statuses = apply_filters( 'trp_editor_get_posts_excluded_statuses', [ "'auto-draft'", "'inherit'" ] ); // If "Any status" is selected, exclude these statuses from being shown

            $slug_translation_table = $this->slug_query->get_translation_table_name();
            $slug_original_table    = $this->slug_query->get_original_table_name();

            $post_types = (array) $args['post_type'];

            $default_post_status = "NOT IN (" . implode( ',', $excluded_post_statuses ) . ")";
            $post_status         = isset( $args['post_status'] ) ? "='%s'" : $default_post_status;

            $post_types_placeholders        = array_fill( 0, count( $post_types ), "%s" );
            $post_types_placeholders_string = implode( ',', $post_types_placeholders );

            $sql = "SELECT p.post_name, p.ID, p.post_type FROM $wpdb->posts as p 
                        LEFT JOIN $slug_original_table as so ON p.post_name = so.original
                        LEFT JOIN $slug_translation_table as st ON st.original_id = so.id
                    WHERE p.post_type IN ( $post_types_placeholders_string )
                        AND p.post_name NOT REGEXP '^[0-9]+(-[0-9]+)?$' AND p.post_status $post_status";

            /* Using UNION to get orphan slugs that have no correspondence to the posts table
            null, null matches number of rows
            */
            $second_sql = " UNION SELECT so.original, null, null FROM $wpdb->posts as p 
                        RIGHT JOIN $slug_original_table as so ON p.post_name = so.original
                        LEFT JOIN $slug_translation_table as st ON st.original_id = so.id
                    WHERE p.ID IS NULL AND so.type = 'post'";

            $conditions = [];
            $second_conditions = [];
            $sql_params = $post_types;
            $second_sql_params = [];

            if ( isset( $args['post_status'] ) ){
                $sql_params[] = $args['post_status'];
            }

            if ( ! empty( $args['search'] ) ) {
                // Use helper method to parse search input for exact match detection
                $search_data = $this->helper->parse_search_input( $args['search'] );
                $is_exact_match = $search_data['is_exact_match'];
                $search_term = $search_data['search_term'];

                if ( $is_exact_match ) {
                    // Use exact match
                    $search_value = urlencode( $search_term );
                    $conditions[] = "(p.post_name = %s OR st.translated = %s)";
                    $second_conditions[] = "(so.original = %s OR st.translated = %s)";
                } else {
                    // Use LIKE with wildcards for partial match
                    $search_value = "%" . urlencode( $search_term ) . "%";
                    $conditions[] = "(p.post_name LIKE %s OR st.translated LIKE %s)";
                    $second_conditions[] = "(so.original LIKE %s OR st.translated LIKE %s)";
                }

                $sql_params = array_merge( $sql_params, [$search_value, $search_value] );
                $second_sql_params = array_merge( $second_sql_params, [$search_value, $search_value] );
            }

            if ( !empty( $args['status'] ) ) {
                $status  = (array) $args['status'];
                $filtered_status  = array_filter( $status, function( $value ) { return $value !== 0; } ); // Remove status 0

                if ( !empty( $args['language'] ) ){
                    $has_language_arg = true;

                    // phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Dynamic SQL query assembly and execution for post slug translation.
                    $status_sub_query = $wpdb->prepare( "SELECT p.post_name FROM $wpdb->posts as p 
                                                                  INNER JOIN $slug_original_table as so on p.post_name = so.original 
                                                                  INNER JOIN $slug_translation_table as st on so.id = st.original_id 
                                                               WHERE st.language = %s ", $args['language'] );
                }

                // Not translated only
                if ( $status === [0] ) {
                    /** When looking for non translated strings in a certain language, we search for status NULL or entries that are not found in the sub-query  */
                    $status_condition = isset( $has_language_arg ) ?
                                        "(st.status IS NULL OR p.post_name NOT IN ($status_sub_query))"
                                        : "st.status IS NULL";

                    $conditions[] = $status_condition;
                }

                // Not translated and another status
                elseif ( in_array( 0, $status ) && count( $status ) > 1 ) {
                    $the_other_status = absint( $filtered_status[0] );

                    // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Subquery string $status_sub_query is safely prepared above.
                    $status_condition = isset( $has_language_arg ) ?
                                        $wpdb->prepare( "( ( st.status IS NULL OR p.post_name NOT IN ($status_sub_query) ) OR ( st.status = %d AND st.language = %s ) )", $the_other_status, $args['language'])
                                        : $wpdb->prepare( "st.status IS NULL OR st.status = %d", $the_other_status );

                    $conditions[] = $status_condition;
                }

                // Automatically translated and manually translated
                else {
                    $status_placeholders = implode( ',', array_fill( 0, count( $status ), '%d' ) );

                    $conditions[] = isset( $has_language_arg) ? "st.status IN ($status_placeholders) AND st.language = %s" : "st.status IN ($status_placeholders)";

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

            $sql .= " GROUP BY p.post_name"; // Remove slug duplicates

            // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- Query string is dynamically assembled and prepared with placeholders and $sql_params.
            $total_nr_posts = count( $wpdb->get_results( $wpdb->prepare( $sql . $second_sql, array_merge($sql_params, $second_sql_params ) ) ) ); // Get total nr of slugs before pagination

            // Append the ORDER BY clause
            if ( !empty( $args['orderby'] ) ) {
                 $order_direction = strtoupper( $args['order'] );
                 $sql .= " ORDER BY p.{$args['orderby']} {$order_direction}";
            }

            $sql .= $second_sql;
            $sql_params = array_merge($sql_params, $second_sql_params );
            // Pagination
            if ( isset( $args['posts_per_page'] ) ) {
                $sql .= " LIMIT %d";
                $sql_params[] = $args['posts_per_page'];

                if ( !empty( $args['offset'] ) ) {
                    $sql .= " OFFSET %d";
                    $sql_params[] = $args['offset'];
                }
            }

            $prepared_query = $wpdb->prepare( $sql, $sql_params );

            $query_results = $wpdb->get_results( $prepared_query );
            // phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter

            foreach ( $query_results as $result ) {
                $result->post_name = $result->post_name;
            }

            return [
                'query_results' => $query_results,
                'total_posts'   => $total_nr_posts
            ];
        }

        public function save_strings()
        {

            // editor api should take care of this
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