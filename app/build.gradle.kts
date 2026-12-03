plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "edu.isufst.flowvia"
    compileSdk = 35

    defaultConfig {
        applicationId = "edu.isufst.flowvia"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"

        // ⬇ Put your Vercel address here (must start with https://)
        buildConfigField("String", "FLOWVIA_URL", "\"https://flowvia.vercel.app\"")
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
}
