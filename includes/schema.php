<?php
/** Create tables and seed default content. Used by the installer. */
function create_schema() {
    $t = [];
    $t[] = "CREATE TABLE IF NOT EXISTS settings (k VARCHAR(60) NOT NULL PRIMARY KEY, v MEDIUMTEXT) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
    $t[] = "CREATE TABLE IF NOT EXISTS admins (id INT AUTO_INCREMENT PRIMARY KEY, username VARCHAR(60) NOT NULL UNIQUE, email VARCHAR(120) NOT NULL DEFAULT '', password_hash VARCHAR(255) NOT NULL, created_at DATETIME NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
    $t[] = "CREATE TABLE IF NOT EXISTS categories (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(80) NOT NULL UNIQUE, slug VARCHAR(100) NOT NULL UNIQUE, description TEXT) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
    $t[] = "CREATE TABLE IF NOT EXISTS games (id INT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(150) NOT NULL, slug VARCHAR(160) NOT NULL UNIQUE, description MEDIUMTEXT, thumb VARCHAR(600) NOT NULL, banner VARCHAR(600) NOT NULL DEFAULT '', url VARCHAR(700) NOT NULL, url_hash CHAR(32) NOT NULL UNIQUE, category_id INT NOT NULL, plays INT NOT NULL DEFAULT 0, featured TINYINT NOT NULL DEFAULT 0, status TINYINT NOT NULL DEFAULT 1, created_at DATETIME NOT NULL, KEY idx_status_created (status, created_at), KEY idx_cat (category_id, status), KEY idx_plays (plays)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
    $t[] = "CREATE TABLE IF NOT EXISTS posts (id INT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(200) NOT NULL, slug VARCHAR(220) NOT NULL UNIQUE, excerpt TEXT, content MEDIUMTEXT, image VARCHAR(600) NOT NULL DEFAULT '', status TINYINT NOT NULL DEFAULT 1, created_at DATETIME NOT NULL, KEY idx_status (status, created_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
    $t[] = "CREATE TABLE IF NOT EXISTS pages (id INT AUTO_INCREMENT PRIMARY KEY, slug VARCHAR(100) NOT NULL UNIQUE, title VARCHAR(200) NOT NULL, content MEDIUMTEXT, footer TINYINT NOT NULL DEFAULT 1, sort INT NOT NULL DEFAULT 0, is_system TINYINT NOT NULL DEFAULT 0) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
    $t[] = "CREATE TABLE IF NOT EXISTS messages (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(120), email VARCHAR(160), message TEXT, is_read TINYINT NOT NULL DEFAULT 0, created_at DATETIME NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
    foreach ($t as $sql) { db()->exec($sql); }
}

function default_settings($siteName) {
    return [
        'site_name' => $siteName,
        'tagline' => 'Play free online games instantly & read gaming insights',
        'contact_email' => 'contact@example.com',
        'accent' => '#6842ff',
        'accent2' => '#8668ff',
        'default_theme' => 'dark',
        'theme_toggle' => '1',
        'meta_title' => $siteName . ' - Free Online Games & Editorial Guides',
        'meta_description' => 'Play thousands of free HTML5 games instantly in your browser and explore gaming guides, strategy tips, and digital insights on ' . $siteName . '.',
        'meta_keywords' => 'free online games, browser games, html5 games, puzzle games, arcade games, gaming guides',
        'footer_text' => '',
        'home_about' => '<h2>Welcome to {site_name}</h2><p>{site_name} is a fast, lightweight web portal where you can jump straight into 2,400+ curated HTML5 games right in your browser—no downloads, no sign-ups, and smooth performance across desktop, tablet, and mobile.</p><p>Explore categories, discover new releases, and read our editorial blog packed with gaming guides, brain-training tips, and browser optimization advice.</p>',
        'per_page' => '48',
        'blog_per_page' => '10',
        'home_posts' => '6',
        'gm_publisher' => '', 'gp_sid' => '', 'logo' => '', 'favicon' => '',
        'ads_enabled' => '1', 'ad_mode' => 'adsterra_first', 'ad_show_label' => '1', 'no_ads_on_game' => '0',
        'adsterra_enabled' => '1',
        'adsterra_popunder' => '<script data-cfasync="false" src="https://afders.org/1/b6797cd89084df64b5fb5624be0a3069"></script>',
        'adsterra_popunder_pos' => 'body',
        'adsterra_socialbar' => '<script data-cfasync="false" src="https://bicea.org/14/a69393b45389b9e4c41008fd7572fada"></script>',
        'adsterra_smartlink' => 'https://arwf.org/4/02b18dadd3fbe9c9b7874ade12338e59', 'adsterra_smartlink_2' => '', 'adsterra_smartlink_3' => '', 'adsterra_smartlink_interval' => '30',
        'adsterra_default_wide' => "<script>atOptions={'key':'8e9fa9591112c08622ff9c9f02c51bf5','format':'iframe','height':90,'width':728,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/8e9fa9591112c08622ff9c9f02c51bf5\"></script>",
        'adsterra_default_side' => "<script>atOptions={'key':'5b20850b69b8986bca22bd7f567bdfce','format':'iframe','height':250,'width':300,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/5b20850b69b8986bca22bd7f567bdfce\"></script>",
        'adsterra_header' => '',
        'adsterra_home' => '<script async fetchpriority="high" data-cfasync="false" src="https://bicea.org/21/a011aef61ee352de5fb1e192e900e579"></script><div id="container-a011aef61ee352de5fb1e192e900e579"></div>',
        'adsterra_home_mid' => '',
        'adsterra_home_cat' => "<script>atOptions={'key':'83ed6dcf2a5d4862894a1bfeea1aaee6','format':'iframe','height':60,'width':468,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/83ed6dcf2a5d4862894a1bfeea1aaee6\"></script>",
        'adsterra_home_cat_1' => '',
        'adsterra_home_cat_2' => "<script>atOptions={'key':'83ed6dcf2a5d4862894a1bfeea1aaee6','format':'iframe','height':60,'width':468,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/83ed6dcf2a5d4862894a1bfeea1aaee6\"></script>",
        'adsterra_home_cat_3' => '',
        'adsterra_home_cat_4' => "<script>atOptions={'key':'83ed6dcf2a5d4862894a1bfeea1aaee6','format':'iframe','height':60,'width':468,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/83ed6dcf2a5d4862894a1bfeea1aaee6\"></script>",
        'adsterra_home_bottom' => "<script>atOptions={'key':'5b20850b69b8986bca22bd7f567bdfce','format':'iframe','height':250,'width':300,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/5b20850b69b8986bca22bd7f567bdfce\"></script>",
        'adsterra_listing_bottom' => '', 'adsterra_game_top' => '',
        'adsterra_game_below' => '<script async fetchpriority="high" data-cfasync="false" src="https://bicea.org/21/a011aef61ee352de5fb1e192e900e579"></script><div id="container-a011aef61ee352de5fb1e192e900e579"></div>',
        'adsterra_game_side' => "<script>atOptions={'key':'5b20850b69b8986bca22bd7f567bdfce','format':'iframe','height':250,'width':300,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/5b20850b69b8986bca22bd7f567bdfce\"></script>",
        'adsterra_game_side_bottom' => "<div style=\"display:flex;gap:8px;justify-content:center;flex-wrap:wrap\"><div><script>atOptions={'key':'67761f7d5913176ed7966b15ed470402','format':'iframe','height':600,'width':160,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/67761f7d5913176ed7966b15ed470402\"></script></div><div><script>atOptions={'key':'2f7f463b4a7c33f746d8ee23636b392f','format':'iframe','height':300,'width':160,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/2f7f463b4a7c33f746d8ee23636b392f\"></script></div></div>",
        'adsterra_game_related' => "<script>atOptions={'key':'83ed6dcf2a5d4862894a1bfeea1aaee6','format':'iframe','height':60,'width':468,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/83ed6dcf2a5d4862894a1bfeea1aaee6\"></script>",
        'adsterra_article' => '<script async fetchpriority="high" data-cfasync="false" src="https://bicea.org/21/a011aef61ee352de5fb1e192e900e579"></script><div id="container-a011aef61ee352de5fb1e192e900e579"></div>',
        'adsterra_article_bottom' => '',
        'adsterra_blog_list' => '<script async fetchpriority="high" data-cfasync="false" src="https://bicea.org/21/a011aef61ee352de5fb1e192e900e579"></script><div id="container-a011aef61ee352de5fb1e192e900e579"></div>',
        'adsterra_blog_bottom' => '',
        'adsterra_page_top' => '<script async fetchpriority="high" data-cfasync="false" src="https://bicea.org/21/a011aef61ee352de5fb1e192e900e579"></script><div id="container-a011aef61ee352de5fb1e192e900e579"></div>',
        'adsterra_page_bottom' => "<script>atOptions={'key':'83ed6dcf2a5d4862894a1bfeea1aaee6','format':'iframe','height':60,'width':468,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/83ed6dcf2a5d4862894a1bfeea1aaee6\"></script>",
        'adsterra_footer' => '',
        'adsterra_sticky_bottom' => "<script>atOptions={'key':'7d4f467ffae40b52f39e8d0f38d22e03','format':'iframe','height':50,'width':320,'params':{}};</script><script data-cfasync=\"false\" src=\"https://bicea.org/22/7d4f467ffae40b52f39e8d0f38d22e03\"></script>",
        'adsense_enabled' => '0', 'adsense_pub_id' => '', 'adsense_auto_ads' => '0',
        'adsense_header' => '', 'adsense_home' => '', 'adsense_game_below' => '', 'adsense_game_side' => '', 'adsense_article' => '', 'adsense_footer' => '',
        'body_end_code' => '',
        'ad_header' => '', 'ad_home' => '', 'ad_game_below' => '', 'ad_game_side' => '', 'ad_article' => '', 'ad_footer' => '',
    ];
}

function seed_starter_posts($onlyMissing = false) {
    $content = require __DIR__ . '/seed_content.php';
    $now = time();
    $d = 1;
    $added = 0;
    foreach ($content['posts'] as $p) {
        $baseSlug = slugify($p['title']);
        if ($onlyMissing && val('SELECT COUNT(*) FROM posts WHERE slug = ? OR title = ?', [$baseSlug, $p['title']])) {
            $d += 2;
            continue;
        }
        q('INSERT INTO posts (title, slug, excerpt, content, image, status, created_at) VALUES (?,?,?,?,?,1,?)', [
            $p['title'], unique_slug('posts', $p['title']), $p['excerpt'], $p['content'], $p['image'], date('Y-m-d H:i:s', $now - $d * 86400),
        ]);
        $added++;
        $d += 2;
    }
    return $added;
}

function seed_site($siteName, $installCount = 2500) {
    foreach (default_settings($siteName) as $k => $v) { set_setting($k, $v); }
    $content = require __DIR__ . '/seed_content.php';

    // pages
    $sort = 1;
    foreach ($content['pages'] as $slug => $p) {
        q('INSERT INTO pages (slug, title, content, footer, sort, is_system) VALUES (?,?,?,?,?,1)', [$slug, $p[0], $p[1], 1, $sort++]);
    }
    // games from bundled catalog
    $cat = json_decode((string)file_get_contents(ROOT . '/data/catalog.json'), true) ?: [];
    $n = 0; $now = time();
    foreach ($cat as $g) {
        $ts = date('Y-m-d H:i:s', $now - random_int(60, 14 * 86400)); // spread over last 2 weeks
        if (add_game(['t' => $g['t'], 'd' => $g['d'], 'i' => $g['i'], 'u' => $g['u'], 'c' => $g['c']], 1, $ts)) { $n++; }
        if ($n >= $installCount) { break; }
    }
    // mark a few featured
    q('UPDATE games SET featured = 1 WHERE status = 1 ORDER BY RAND() LIMIT 8');
    // posts
    seed_starter_posts(false);
    return $n;
}
