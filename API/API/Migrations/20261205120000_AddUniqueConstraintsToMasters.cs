using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace API.Migrations
{
    /// <inheritdoc />
    public partial class AddUniqueConstraintsToMasters : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<string>(
                name: "UniversityName",
                table: "Universities",
                type: "varchar(255)",
                maxLength: 255,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "longtext")
                .Annotation("MySql:CharSet", "utf8mb4")
                .OldAnnotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AlterColumn<string>(
                name: "CollegeName",
                table: "Colleges",
                type: "varchar(255)",
                maxLength: 255,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "longtext")
                .Annotation("MySql:CharSet", "utf8mb4")
                .OldAnnotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AlterColumn<string>(
                name: "CollegeCode",
                table: "Colleges",
                type: "varchar(255)",
                maxLength: 255,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "longtext")
                .Annotation("MySql:CharSet", "utf8mb4")
                .OldAnnotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AlterColumn<string>(
                name: "Name",
                table: "Courses",
                type: "varchar(255)",
                maxLength: 255,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "longtext")
                .Annotation("MySql:CharSet", "utf8mb4")
                .OldAnnotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AlterColumn<string>(
                name: "SubName",
                table: "Subjects",
                type: "varchar(255)",
                maxLength: 255,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "longtext")
                .Annotation("MySql:CharSet", "utf8mb4")
                .OldAnnotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AlterColumn<string>(
                name: "SubCode",
                table: "Subjects",
                type: "varchar(255)",
                maxLength: 255,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "longtext")
                .Annotation("MySql:CharSet", "utf8mb4")
                .OldAnnotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AlterColumn<string>(
                name: "SessionName",
                table: "Sessions",
                type: "varchar(255)",
                maxLength: 255,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "longtext")
                .Annotation("MySql:CharSet", "utf8mb4")
                .OldAnnotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AlterColumn<string>(
                name: "ProjectName",
                table: "Projects",
                type: "varchar(255)",
                maxLength: 255,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "longtext")
                .Annotation("MySql:CharSet", "utf8mb4")
                .OldAnnotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AlterColumn<string>(
                name: "PaperName",
                table: "Papers",
                type: "varchar(255)",
                maxLength: 255,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "longtext")
                .Annotation("MySql:CharSet", "utf8mb4")
                .OldAnnotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.CreateIndex(
                name: "IX_Universities_UniversityName",
                table: "Universities",
                column: "UniversityName",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Colleges_CollegeName",
                table: "Colleges",
                column: "CollegeName",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Colleges_CollegeCode",
                table: "Colleges",
                column: "CollegeCode",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Courses_UniversityId_Name",
                table: "Courses",
                columns: new[] { "UniversityId", "Name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Subjects_SubName",
                table: "Subjects",
                column: "SubName",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Subjects_SubCode",
                table: "Subjects",
                column: "SubCode",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Sessions_SessionName",
                table: "Sessions",
                column: "SessionName",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Projects_UniversityId_ProjectName",
                table: "Projects",
                columns: new[] { "UniversityId", "ProjectName" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Papers_PaperName_UniversityId",
                table: "Papers",
                columns: new[] { "PaperName", "UniversityId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_questiontypes_Questiontype",
                table: "questiontypes",
                column: "Questiontype",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(name: "IX_Universities_UniversityName", table: "Universities");
            migrationBuilder.DropIndex(name: "IX_Colleges_CollegeName", table: "Colleges");
            migrationBuilder.DropIndex(name: "IX_Colleges_CollegeCode", table: "Colleges");
            migrationBuilder.DropIndex(name: "IX_Courses_UniversityId_Name", table: "Courses");
            migrationBuilder.DropIndex(name: "IX_Subjects_SubName", table: "Subjects");
            migrationBuilder.DropIndex(name: "IX_Subjects_SubCode", table: "Subjects");
            migrationBuilder.DropIndex(name: "IX_Sessions_SessionName", table: "Sessions");
            migrationBuilder.DropIndex(name: "IX_Projects_UniversityId_ProjectName", table: "Projects");
            migrationBuilder.DropIndex(name: "IX_Papers_PaperName_UniversityId", table: "Papers");
            migrationBuilder.DropIndex(name: "IX_questiontypes_Questiontype", table: "questiontypes");
        }
    }
}
