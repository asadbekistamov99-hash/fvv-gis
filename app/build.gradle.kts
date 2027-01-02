plugins {
    id("com.android.application")
}

// The site the app opens: -PsiteUrl=https://gis.example.uz/
val siteUrl = providers.gradleProperty("siteUrl").getOrElse("https://hozak-nine.vercel.app/")
// Updates install over the old app only when signed with the same key, which is kept outside the repository.
val keystorePath = providers.environmentVariable("FVV_KEYSTORE").orNull

android {
    namespace = "uz.fvvgis.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.aistudio.fvvgis.xkmqzp"
        minSdk = 24
        targetSdk = 36
        versionCode = 2
        versionName = "1.1.0"
        buildConfigField("String", "SITE_URL", "\"$siteUrl\"")
    }

    signingConfigs {
        if (keystorePath != null) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("FVV_KEYSTORE_PASSWORD")
                keyAlias = "fvvgis"
                keyPassword = System.getenv("FVV_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("release")
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
    // Play services bring an old one, which breaks activity results.
    implementation("androidx.fragment:fragment:1.8.6")
    implementation("androidx.credentials:credentials:1.5.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.5.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
}
