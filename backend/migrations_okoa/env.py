import logging
from logging.config import fileConfig

from flask import current_app
from sqlalchemy import inspect

from alembic import context

# this is the Alembic Config object, which provides
# access to the values within the .ini file in use.
config = context.config

# Interpret the config file for Python logging.
# This line sets up loggers basically.
fileConfig(config.config_file_name)
logger = logging.getLogger('alembic.env')


def get_engine():
    try:
        # this works with Flask-SQLAlchemy<3 and Alchemical
        return current_app.extensions['migrate'].db.get_engine()
    except (TypeError, AttributeError):
        # this works with Flask-SQLAlchemy>=3
        return current_app.extensions['migrate'].db.engine


def get_engine_url():
    try:
        return get_engine().url.render_as_string(hide_password=False).replace(
            '%', '%%')
    except AttributeError:
        return str(get_engine().url).replace('%', '%%')


# add your model's MetaData object here
# for 'autogenerate' support
# from myapp import mymodel
# target_metadata = mymodel.Base.metadata
config.set_main_option('sqlalchemy.url', get_engine_url())
target_db = current_app.extensions['migrate'].db

# other values from the config, defined by the needs of env.py,
# can be acquired:
# my_important_option = config.get_main_option("my_important_option")
# ... etc.


def get_metadata():
    if hasattr(target_db, 'metadatas'):
        return target_db.metadatas[None]
    return target_db.metadata


def _ensure_mysql_version_column_capacity(connection, configure_args):
    if connection.dialect.name != "mysql":
        return

    table_name = configure_args.get("version_table", "alembic_version")
    schema = configure_args.get("version_table_schema")
    preparer = connection.dialect.identifier_preparer
    qualified_table = (
        f"{preparer.quote_schema(schema)}.{preparer.quote(table_name)}"
        if schema
        else preparer.quote(table_name)
    )
    inspector = inspect(connection)
    if not inspector.has_table(table_name, schema=schema):
        connection.exec_driver_sql(
            f"CREATE TABLE {qualified_table} "
            "(version_num VARCHAR(64) NOT NULL, PRIMARY KEY (version_num))"
        )
        return

    version_column = next(
        (
            column
            for column in inspector.get_columns(table_name, schema=schema)
            if column["name"] == "version_num"
        ),
        None,
    )
    if version_column is None:
        raise RuntimeError("Alembic version table has no version_num column")
    if (getattr(version_column["type"], "length", None) or 0) < 64:
        column_name = preparer.quote("version_num")
        connection.exec_driver_sql(
            f"ALTER TABLE {qualified_table} "
            f"MODIFY {column_name} VARCHAR(64) NOT NULL"
        )


def run_migrations_offline():
    """Run migrations in 'offline' mode.

    This configures the context with just a URL
    and not an Engine, though an Engine is acceptable
    here as well.  By skipping the Engine creation
    we don't even need a DBAPI to be available.

    Calls to context.execute() here emit the given string to the
    script output.

    """
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url, target_metadata=get_metadata(), literal_binds=True
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online():
    """Run migrations in 'online' mode.

    In this scenario we need to create an Engine
    and associate a connection with the context.

    """

    # this callback is used to prevent an auto-migration from being generated
    # when there are no changes to the schema
    # reference: http://alembic.zzzcomputing.com/en/latest/cookbook.html
    def process_revision_directives(context, revision, directives):
        if getattr(config.cmd_opts, 'autogenerate', False):
            script = directives[0]
            if script.upgrade_ops.is_empty():
                directives[:] = []
                logger.info('No changes in schema detected.')

    conf_args = current_app.extensions['migrate'].configure_args
    if conf_args.get("process_revision_directives") is None:
        conf_args["process_revision_directives"] = process_revision_directives

    connectable = get_engine()

    with connectable.connect() as connection:
        _ensure_mysql_version_column_capacity(connection, conf_args)
        context.configure(
            connection=connection,
            target_metadata=get_metadata(),
            **conf_args
        )

        with context.begin_transaction():
            context.run_migrations()
        if connection.dialect.name == "mysql":
            # MySQL DDL commits implicitly, so persist the final version update.
            connection.exec_driver_sql("COMMIT")
        elif connection.in_transaction():
            connection.commit()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
